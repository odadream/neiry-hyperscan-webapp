/**
 * Neiry Hyperscan — Tech Noir Visualizer
 *
 * Three attractors (people), each with 4 particle clouds (rhythms).
 * Particles form spindles when band power approaches 1.0.
 * Sync threads connect attractors based on inter-brain synchrony.
 *
 * Receives OSC-like data via WebSocket from Python bridge,
 * or falls back to simulated data for preview.
 */

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

const CONFIG = {
  particleCount: 3000,       // total particles = 3000 / 3 / 4 = 250 per band
  attractorSpacing: 4.0,
  spindleThreshold: 0.75,
  threadSegments: 64,
  threadStrands: 8,
  bloomStrength: 0.8,        // reduced bloom
  bloomRadius: 0.3,
  bloomThreshold: 0.2,       // higher threshold = less bloom
  wsPort: 8080,              // WebSocket bridge port
  particleSize: 2.0,         // base particle size
};

// ---------------------------------------------------------------------------
// State — updated by OSC/WebSocket
// ---------------------------------------------------------------------------

// Device metadata registry
// Maps short device IDs to full info
const DEVICE_REGISTRY = {
  // Real devices (MAC suffix = last 6 chars of source_id, sanitized)
  // Person mapping: P1=820976, P2=822058, P3=822204
  '3461': { serial: '822058', mac: 'fc:e3:27:df:34:61', name: 'Headband', battery: null, status: 'offline' },
  '3ba8': { serial: '822204', mac: 'c1:ce:e2:e5:3b:a8', name: 'Headband', battery: null, status: 'offline' },
  '6aa8': { serial: '820976', mac: 'c3:d3:02:0e:6a:a8', name: 'Headband', battery: null, status: 'offline' },
  // Simulator
  'sim0': { serial: 'SIM-A', mac: 'neiry-sim-0', name: 'Simulator', battery: 100, status: 'sim' },
  'sim1': { serial: 'SIM-B', mac: 'neiry-sim-1', name: 'Simulator', battery: 100, status: 'sim' },
  'sim2': { serial: 'SIM-C', mac: 'neiry-sim-2', name: 'Simulator', battery: 100, status: 'sim' },
};

const state = {
  // Band powers: [person] as Vector4 for Three.js shader compatibility
  // band = 0:theta, 1:alpha, 2:beta, 3:gamma
  // Relative band powers (theta+alpha+beta+gamma = 1.0)
  bandPowers: [
    new THREE.Vector4(0.20, 0.50, 0.20, 0.10),  // P1
    new THREE.Vector4(0.25, 0.40, 0.25, 0.10),  // P2
    new THREE.Vector4(0.20, 0.45, 0.25, 0.10),  // P3
  ],
  // Sync matrix (upper triangular): [0]=P1-P2, [1]=P1-P3, [2]=P2-P3
  syncMatrix: new Float32Array([0.3, 0.5, 0.2]),
  time: 0,
  // Data source tracking
  dataSource: 'offline', // 'offline' | 'sim' | 'real'
  activeDevices: new Map(), // personIdx -> { deviceId, serial, battery, lastSeen }
};

// ---------------------------------------------------------------------------
// Scene Setup
// ---------------------------------------------------------------------------

const scene = new THREE.Scene();
scene.fog = new THREE.FogExp2(0x050508, 0.08);

const camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.1, 100);
camera.position.set(0, 3, 8);

const renderer = new THREE.WebGLRenderer({
  antialias: true,
  alpha: true,
  powerPreference: 'high-performance',
});
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.toneMapping = THREE.ReinhardToneMapping;
document.body.appendChild(renderer.domElement);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.05;
controls.autoRotate = true;
controls.autoRotateSpeed = 0.3;

// Post-processing: Bloom
const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
const bloomPass = new UnrealBloomPass(
  new THREE.Vector2(window.innerWidth, window.innerHeight),
  CONFIG.bloomStrength,
  CONFIG.bloomRadius,
  CONFIG.bloomThreshold
);
composer.addPass(bloomPass);

// ---------------------------------------------------------------------------
// GPU Detection
// ---------------------------------------------------------------------------
const gl = renderer.getContext();
const gpuInfo = {
  renderer: gl.getParameter(gl.RENDERER),
  vendor: gl.getParameter(gl.VENDOR),
  maxTextureSize: gl.getParameter(gl.MAX_TEXTURE_SIZE),
  maxViewportDims: gl.getParameter(gl.MAX_VIEWPORT_DIMS),
};
console.log('[GPU]', gpuInfo.renderer, '|', gpuInfo.vendor);

// ---------------------------------------------------------------------------
// UI Controls Setup
// ---------------------------------------------------------------------------
function setupControls(particles, threads, cores) {
  const sliders = {
    'slider-bloom': { target: bloomPass, prop: 'strength', display: 'val-bloom' },
    'slider-particle': { target: particles.material.uniforms.uParticleSize, prop: 'value', display: 'val-particle' },
    'slider-spindle': { target: particles.material.uniforms.uSpindleThreshold, prop: 'value', display: 'val-spindle' },
    'slider-glow': { target: threads.material.uniforms.uThreadGlow, prop: 'value', display: 'val-glow' },
    'slider-rotate': { target: controls, prop: 'autoRotateSpeed', display: 'val-rotate' },
    'slider-cam': { target: null, prop: null, display: 'val-cam', callback: (v) => { camera.position.z = parseFloat(v); } },
  };

  for (const [id, cfg] of Object.entries(sliders)) {
    const el = document.getElementById(id);
    if (!el) continue;
    el.addEventListener('input', (e) => {
      const val = parseFloat(e.target.value);
      document.getElementById(cfg.display).textContent = val.toFixed(2);
      if (cfg.callback) {
        cfg.callback(val);
      } else if (cfg.target) {
        cfg.target[cfg.prop] = val;
      }
    });
  }

  // Update GPU info
  const gpuEl = document.getElementById('gpu-renderer');
  if (gpuEl) gpuEl.textContent = gpuInfo.renderer;
}

// FPS Counter
let frameCount = 0;
let lastFpsTime = performance.now();
function updateFPS() {
  frameCount++;
  const now = performance.now();
  if (now - lastFpsTime >= 1000) {
    const fps = Math.round(frameCount * 1000 / (now - lastFpsTime));
    const fpsEl = document.getElementById('fps-counter');
    if (fpsEl) fpsEl.textContent = fps;
    frameCount = 0;
    lastFpsTime = now;
  }
}

// ---------------------------------------------------------------------------
// Attractor Positions (triangle formation)
// ---------------------------------------------------------------------------

const attractorPositions = [
  new THREE.Vector3(-CONFIG.attractorSpacing, 0, 0),
  new THREE.Vector3(CONFIG.attractorSpacing * 0.5, 0, CONFIG.attractorSpacing * 0.866),
  new THREE.Vector3(CONFIG.attractorSpacing * 0.5, 0, -CONFIG.attractorSpacing * 0.866),
];

// ---------------------------------------------------------------------------
// Particle System
// ---------------------------------------------------------------------------

async function loadShader(url) {
  const res = await fetch(url);
  return res.text();
}

async function createParticleSystem() {
  const [vertSrc, fragSrc] = await Promise.all([
    loadShader('./src/shaders/particle.vert'),
    loadShader('./src/shaders/particle.frag'),
  ]);

  const particlesPerBand = Math.floor(CONFIG.particleCount / 12); // 3 people * 4 bands
  const totalParticles = particlesPerBand * 12;

  const geometry = new THREE.BufferGeometry();

  const positions = new Float32Array(totalParticles * 3);
  const attractorIdx = new Float32Array(totalParticles);
  const bandIdx = new Float32Array(totalParticles);
  const orbitRadius = new Float32Array(totalParticles);
  const orbitSpeed = new Float32Array(totalParticles);
  const orbitPhase = new Float32Array(totalParticles);
  const spindlePhase = new Float32Array(totalParticles);

  let p = 0;
  for (let a = 0; a < 3; a++) {
    for (let b = 0; b < 4; b++) {
      for (let i = 0; i < particlesPerBand; i++) {
        const idx = p++;
        attractorIdx[idx] = a;
        bandIdx[idx] = b;
        orbitRadius[idx] = 0.5 + Math.random() * 2.0;
        orbitSpeed[idx] = 0.2 + Math.random() * 1.5;
        orbitPhase[idx] = Math.random() * Math.PI * 2;
        spindlePhase[idx] = Math.random() * Math.PI * 2;
      }
    }
  }

  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('aAttractorIdx', new THREE.BufferAttribute(attractorIdx, 1));
  geometry.setAttribute('aBandIdx', new THREE.BufferAttribute(bandIdx, 1));
  geometry.setAttribute('aOrbitRadius', new THREE.BufferAttribute(orbitRadius, 1));
  geometry.setAttribute('aOrbitSpeed', new THREE.BufferAttribute(orbitSpeed, 1));
  geometry.setAttribute('aOrbitPhase', new THREE.BufferAttribute(orbitPhase, 1));
  geometry.setAttribute('aSpindlePhase', new THREE.BufferAttribute(spindlePhase, 1));

  const material = new THREE.ShaderMaterial({
    vertexShader: vertSrc,
    fragmentShader: fragSrc,
    uniforms: {
      uTime: { value: 0 },
      uAttractors: { value: attractorPositions },
      uBandPowers: { value: state.bandPowers },
      uSyncMatrix: { value: state.syncMatrix },
      uSpindleThreshold: { value: CONFIG.spindleThreshold },
      uParticleSize: { value: CONFIG.particleSize },
    },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });

  return new THREE.Points(geometry, material);
}

// ---------------------------------------------------------------------------
// Thread System (sync connections)
// ---------------------------------------------------------------------------

async function createThreadSystem() {
  const [vertSrc, fragSrc] = await Promise.all([
    loadShader('./src/shaders/thread.vert'),
    loadShader('./src/shaders/thread.frag'),
  ]);

  const segments = CONFIG.threadSegments;  // points per strand
  const strands = CONFIG.threadStrands;      // strands per pair
  const pairs = 3;
  // For LineSegments: each segment needs 2 vertices
  const vertsPerStrand = segments;
  const totalVerts = vertsPerStrand * strands * pairs;
  // Indices: each line segment connects (i, i+1) within each strand
  const totalIndices = (segments - 1) * 2 * strands * pairs;

  const geometry = new THREE.BufferGeometry();

  const pairIdx = new Float32Array(totalVerts);
  const segmentT = new Float32Array(totalVerts);
  const strandIdx = new Float32Array(totalVerts);

  let v = 0;
  for (let pair = 0; pair < pairs; pair++) {
    for (let strand = 0; strand < strands; strand++) {
      for (let seg = 0; seg < segments; seg++) {
        pairIdx[v] = pair;
        segmentT[v] = seg / (segments - 1);
        strandIdx[v] = strand;
        v++;
      }
    }
  }

  // Build indices for LineSegments: each consecutive pair of points forms a line
  const indices = new Uint16Array(totalIndices);
  let idx = 0;
  let base = 0;
  for (let pair = 0; pair < pairs; pair++) {
    for (let strand = 0; strand < strands; strand++) {
      for (let seg = 0; seg < segments - 1; seg++) {
        indices[idx++] = base + seg;
        indices[idx++] = base + seg + 1;
      }
      base += segments;
    }
  }

  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(totalVerts * 3), 3));
  geometry.setAttribute('aPairIdx', new THREE.BufferAttribute(pairIdx, 1));
  geometry.setAttribute('aSegmentT', new THREE.BufferAttribute(segmentT, 1));
  geometry.setAttribute('aStrandIdx', new THREE.BufferAttribute(strandIdx, 1));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));

  const material = new THREE.ShaderMaterial({
    vertexShader: vertSrc,
    fragmentShader: fragSrc,
    uniforms: {
      uTime: { value: 0 },
      uAttractors: { value: attractorPositions },
      uSyncMatrix: { value: state.syncMatrix },
      uThreadGlow: { value: 1.0 },
    },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });

  return new THREE.LineSegments(geometry, material);
}

// ---------------------------------------------------------------------------
// Attractor Cores
// ---------------------------------------------------------------------------

async function createAttractorCores() {
  const [vertSrc, fragSrc] = await Promise.all([
    loadShader('./src/shaders/attractor.vert'),
    loadShader('./src/shaders/attractor.frag'),
  ]);

  const geometry = new THREE.IcosahedronGeometry(1, 4);
  const count = 3;

  const instanced = new THREE.InstancedBufferGeometry();
  instanced.index = geometry.index;
  instanced.attributes.position = geometry.attributes.position;
  instanced.attributes.normal = geometry.attributes.normal;

  const attractorIdx = new Float32Array(geometry.attributes.position.count * count);
  for (let i = 0; i < count; i++) {
    for (let v = 0; v < geometry.attributes.position.count; v++) {
      attractorIdx[i * geometry.attributes.position.count + v] = i;
    }
  }
  instanced.setAttribute('aAttractorIdx', new THREE.InstancedBufferAttribute(attractorIdx, 1));

  const material = new THREE.ShaderMaterial({
    vertexShader: vertSrc,
    fragmentShader: fragSrc,
    uniforms: {
      uTime: { value: 0 },
      uAttractors: { value: attractorPositions },
      uBandPowers: { value: state.bandPowers },
      uCameraPos: { value: camera.position },
    },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });

  return new THREE.Mesh(instanced, material);
}

// ---------------------------------------------------------------------------
// WebSocket OSC Bridge
// ---------------------------------------------------------------------------

let wsConnected = false;
let wsLastMessageTime = 0;
let wsFirstConnectAttempt = true;
const WS_TIMEOUT_MS = 2000; // fallback to demo if no data for 2s

function connectWebSocket() {
  const ws = new WebSocket(`ws://localhost:${CONFIG.wsPort}`);

  ws.onopen = () => {
    console.log('[WS] Connected to OSC bridge');
    wsConnected = true;
    wsFirstConnectAttempt = false;
  };

  ws.onmessage = (event) => {
    const msg = JSON.parse(event.data);
    if (msg.address && msg.args) {
      handleOSC(msg.address, msg.args);
    }
    wsLastMessageTime = performance.now();
  };

  ws.onclose = () => {
    console.log('[WS] Disconnected, retrying in 2s...');
    wsConnected = false;
    wsFirstConnectAttempt = false;
    setTimeout(connectWebSocket, 2000);
  };

  ws.onerror = (err) => {
    console.warn('[WS] Error:', err);
    wsConnected = false;
  };
}

function handleOSC(address, args) {
  const parts = address.split('/').filter(Boolean);

  // /neiry/<device_id>/<band> <value>
  // Skip aggregate addresses like /neiry/all/alpha
  if (parts[0] === 'neiry' && parts.length === 3 && parts[1] !== 'all') {
    const deviceId = parts[1];
    const band = parts[2];
    const value = parseFloat(args[0]);

    const personIdx = getPersonIndex(deviceId);
    const bandIdx = ['theta', 'alpha', 'beta', 'gamma'].indexOf(band);
    if (personIdx >= 0 && bandIdx >= 0) {
      // Update Vector4 component
      const v = state.bandPowers[personIdx];
      if (bandIdx === 0) v.x = value;
      else if (bandIdx === 1) v.y = value;
      else if (bandIdx === 2) v.z = value;
      else if (bandIdx === 3) v.w = value;

      // Track device metadata
      trackDevice(deviceId, personIdx);
    }
  }

  // /neiry/sync/<pair>/<metric>/<band> <value>
  if (parts[0] === 'neiry' && parts[1] === 'sync' && parts.length === 5) {
    const pairStr = parts[2];
    const value = parseFloat(args[0]);

    const pairIdx = getPairIndex(pairStr);
    if (pairIdx >= 0) {
      state.syncMatrix[pairIdx] = value;
    }
  }

  // /neiry/status/<device_id>/battery <level>
  // /neiry/status/<device_id>/serial <serial>
  // /neiry/status/<device_id>/connected <0|1>
  if (parts[0] === 'neiry' && parts[1] === 'status' && parts.length === 4) {
    const deviceId = parts[2];
    const attr = parts[3];
    const value = args[0];

    const personIdx = getPersonIndex(deviceId);
    if (personIdx >= 0) {
      const dev = state.activeDevices.get(personIdx) || {
        deviceId,
        serial: 'UNKNOWN',
        name: 'Unknown',
        battery: null,
        status: 'unknown',
      };

      if (attr === 'battery') {
        dev.battery = parseInt(value, 10);
      } else if (attr === 'serial') {
        dev.serial = value;
      } else if (attr === 'connected') {
        dev.status = parseFloat(value) > 0.5 ? 'online' : 'offline';
      }

      state.activeDevices.set(personIdx, dev);
      state.dataSource = 'real';
    }
  }
}

function trackDevice(deviceId, personIdx) {
  const now = performance.now();
  const reg = DEVICE_REGISTRY[deviceId];

  if (reg) {
    // Determine data source
    if (reg.status === 'sim') {
      state.dataSource = 'sim';
    } else if (['online', 'streaming'].includes(reg.status)) {
      state.dataSource = 'real';
    } else if (state.dataSource === 'offline') {
      state.dataSource = 'real';
    }

    // Update active device info
    state.activeDevices.set(personIdx, {
      deviceId,
      serial: reg.serial,
      name: reg.name,
      battery: reg.battery,
      lastSeen: now,
      status: reg.status,
    });
  } else {
    // Unknown device — try to find by person index from DEVICE_MAP
    state.dataSource = 'real';
    // Look up serial from reverse mapping
    let foundSerial = deviceId;
    let foundName = 'Device';
    for (const [id, idx] of Object.entries(DEVICE_MAP)) {
      if (idx === personIdx && id.length === 6) { // MAC suffix length
        // This is the MAC suffix, find serial from registry
        const regEntry = DEVICE_REGISTRY[id];
        if (regEntry) {
          foundSerial = regEntry.serial;
          foundName = regEntry.name;
          break;
        }
      }
    }
    state.activeDevices.set(personIdx, {
      deviceId,
      serial: foundSerial,
      name: foundName,
      battery: null,
      lastSeen: now,
      status: 'online',
    });
  }
}

// Device ID to person index mapping
// Maps serial numbers / MAC suffixes to visualizer person slots
// Person mapping: P1=820976, P2=822058, P3=822204
const DEVICE_MAP = {
  // Real devices (serial numbers from HotSwap registry)
  '820976': 0,   // P1: c3:d3:02:0e:6a:a8
  '822058': 1,   // P2: fc:e3:27:df:34:61
  '822204': 2,   // P3: c1:ce:e2:e5:3b:a8
  // Simulator IDs (from lsl-simulator.py source_id)
  'sim0': 0,     // neiry-sim-0
  'sim1': 1,     // neiry-sim-1
  'sim2': 2,     // neiry-sim-2
  // MAC-based IDs from lsl-bridge.py / lsl-exporter.ts
  // source_id[-6:] with : and - removed
  '6aa8': 0,     // P1: c3:d3:02:0e:6a:a8 -> "6a:a8" -> "6aa8"
  '3461': 1,     // P2: fc:e3:27:df:34:61 -> "34:61" -> "3461"
  '3ba8': 2,     // P3: c1:ce:e2:e5:3b:a8 -> "3b:a8" -> "3ba8"
  // demo-generator IDs
  'p0': 0,
  'p1': 1,
  'p2': 2,
};

function getPersonIndex(deviceId) {
  // Exact match from known device map
  if (DEVICE_MAP[deviceId] !== undefined) {
    return DEVICE_MAP[deviceId];
  }
  // Fallback: try to extract numeric suffix
  const match = deviceId.match(/(\d+)$/);
  if (match) {
    const num = parseInt(match[1], 10);
    if (num >= 0 && num <= 2) return num;
  }
  // Last resort: first char digit
  const firstDigit = parseInt(deviceId[0], 10);
  if (!isNaN(firstDigit) && firstDigit >= 0 && firstDigit <= 2) {
    return firstDigit;
  }
  console.warn(`[WS] Unknown device ID: ${deviceId}, assigning to person 0`);
  return 0; // don't drop data, assign to first person
}

function getPairIndex(pairStr) {
  // Extract device IDs from pair string like "822058_822204" or "sim0_sim1"
  const parts = pairStr.split('_');
  if (parts.length === 2) {
    const idxA = getPersonIndex(parts[0]);
    const idxB = getPersonIndex(parts[1]);
    // Map pair to upper-triangular index: (0,1)->0, (0,2)->1, (1,2)->2
    if (idxA === 0 && idxB === 1) return 0;
    if (idxA === 0 && idxB === 2) return 1;
    if (idxA === 1 && idxB === 2) return 2;
    // Handle reversed order
    if (idxA === 1 && idxB === 0) return 0;
    if (idxA === 2 && idxB === 0) return 1;
    if (idxA === 2 && idxB === 1) return 2;
  }
  // Legacy fallback
  if (pairStr.includes('0') && pairStr.includes('1')) return 0;
  if (pairStr.includes('0') && pairStr.includes('2')) return 1;
  if (pairStr.includes('1') && pairStr.includes('2')) return 2;
  return -1;
}

// ---------------------------------------------------------------------------
// Simulated Data (for preview without OSC)
// ---------------------------------------------------------------------------

function updateSimulatedData(dt) {
  const t = state.time;

  // Simulate rhythmic band power fluctuations (relative powers, sum ≈ 1.0)
  for (let p = 0; p < 3; p++) {
    const offset = p * 1.5;
    // Base spectral composition + rhythmic modulation
    let theta = 0.25 + 0.15 * Math.sin(t * 0.7 + offset);
    let alpha = 0.35 + 0.2 * Math.sin(t * 1.2 + offset + 1);
    let beta  = 0.25 + 0.15 * Math.sin(t * 1.8 + offset + 2);
    let gamma = 0.15 + 0.1 * Math.sin(t * 2.5 + offset + 3);

    // Ensure non-negative
    theta = Math.max(0.01, theta);
    alpha = Math.max(0.01, alpha);
    beta  = Math.max(0.01, beta);
    gamma = Math.max(0.01, gamma);

    // Normalize to sum = 1.0 (relative power distribution)
    const sum = theta + alpha + beta + gamma;
    state.bandPowers[p].set(
      theta / sum,
      alpha / sum,
      beta  / sum,
      gamma / sum
    );
  }

  // Simulate sync oscillations
  state.syncMatrix[0] = 0.3 + 0.5 * Math.sin(t * 0.5);       // P1-P2
  state.syncMatrix[1] = 0.2 + 0.4 * Math.sin(t * 0.7 + 1);   // P1-P3
  state.syncMatrix[2] = 0.25 + 0.45 * Math.sin(t * 0.6 + 2); // P2-P3

  // Clamp sync to [0, 1]
  for (let i = 0; i < 3; i++) {
    state.syncMatrix[i] = Math.max(0, Math.min(1, state.syncMatrix[i]));
  }
}

// ---------------------------------------------------------------------------
// UI Update
// ---------------------------------------------------------------------------

function updateUI() {
  // Update data source status
  const sourceEl = document.getElementById('data-source');
  if (sourceEl) {
    const sourceColors = {
      'offline': 'status-offline',
      'sim': 'status-sim',
      'real': 'status-real',
    };
    const sourceLabels = {
      'offline': 'OFFLINE',
      'sim': 'SIMULATION',
      'real': 'LIVE DEVICES',
    };
    const cls = sourceColors[state.dataSource] || 'status-offline';
    const label = sourceLabels[state.dataSource] || 'OFFLINE';
    sourceEl.innerHTML = `SOURCE: <span class="${cls}">${label}</span>`;
  }

  // Update per-device info
  for (let p = 0; p < 3; p++) {
    const devInfo = state.activeDevices.get(p);

    // Header: tag + battery
    const tagEl = document.getElementById(`dev${p}-tag`);
    const battEl = document.getElementById(`dev${p}-battery`);
    if (tagEl && devInfo) {
      tagEl.textContent = devInfo.serial;
    } else if (tagEl) {
      tagEl.textContent = '--';
    }
    if (battEl && devInfo && devInfo.battery !== null) {
      const batt = devInfo.battery;
      let battCls = 'battery';
      if (batt < 20) battCls = 'battery-critical';
      else if (batt < 50) battCls = 'battery-low';
      battEl.innerHTML = `<span class="${battCls}">${batt}%</span>`;
    } else if (battEl) {
      battEl.textContent = '--%';
    }

    // Band values
    const el = document.getElementById(`dev${p}`);
    if (el) {
      const v = state.bandPowers[p];
      const vals = `theta:${v.x.toFixed(2)} alpha:${v.y.toFixed(2)} beta:${v.z.toFixed(2)} gamma:${v.w.toFixed(2)}`;
      el.innerHTML = `<span class="value">${vals}</span>`;
    }
  }

  // Sync values
  const pairs = ['sync01', 'sync02', 'sync12'];
  for (let i = 0; i < 3; i++) {
    const el = document.getElementById(pairs[i]);
    if (el) {
      el.innerHTML = `SYNC ${['1-2', '1-3', '2-3'][i]}: <span class="sync">${state.syncMatrix[i].toFixed(2)}</span>`;
    }
  }
}

// ---------------------------------------------------------------------------
// Main Loop
// ---------------------------------------------------------------------------

async function init() {
  console.log('[INIT] Starting Neiry Hyperscan visualizer...');

  let particles, threads, cores;
  try {
    [particles, threads, cores] = await Promise.all([
      createParticleSystem(),
      createThreadSystem(),
      createAttractorCores(),
    ]);
    console.log('[INIT] All systems created');
  } catch (err) {
    console.error('[INIT] Failed to create visualizer systems:', err);
    document.body.innerHTML = `
      <div style="color:#ff0055; font-family:monospace; padding:40px;">
        <h2>Visualizer Error</h2>
        <pre>${err.message}</pre>
        <p>Check browser console for details.</p>
      </div>
    `;
    return;
  }

  scene.add(particles);
  scene.add(threads);
  scene.add(cores);

  // Setup UI controls (now that all materials exist)
  setupControls(particles, threads, cores);

  // Try WebSocket, fallback to simulation
  connectWebSocket();

  const clock = new THREE.Clock();

  function animate() {
    requestAnimationFrame(animate);

    const dt = clock.getDelta();
    state.time += dt;

    // Use simulated data only when no WebSocket connection or no recent data
    const timeSinceLastMsg = performance.now() - wsLastMessageTime;
    // Only use demo if: not connected AND we've tried connecting at least once
    // OR connected but no messages for timeout period
    const useDemo = (!wsConnected && !wsFirstConnectAttempt) || (wsConnected && timeSinceLastMsg > WS_TIMEOUT_MS);
    if (useDemo) {
      updateSimulatedData(dt);
    }

    // Update uniforms
    particles.material.uniforms.uTime.value = state.time;
    particles.material.uniforms.uBandPowers.value = state.bandPowers;
    particles.material.uniforms.uSyncMatrix.value = state.syncMatrix;

    threads.material.uniforms.uTime.value = state.time;
    threads.material.uniforms.uSyncMatrix.value = state.syncMatrix;

    cores.material.uniforms.uTime.value = state.time;
    cores.material.uniforms.uBandPowers.value = state.bandPowers;
    cores.material.uniforms.uCameraPos.value = camera.position;

    controls.update();
    updateUI();
    updateFPS();

    composer.render();
  }

  animate();
}

// ---------------------------------------------------------------------------
// Resize Handler
// ---------------------------------------------------------------------------

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  composer.setSize(window.innerWidth, window.innerHeight);
});

// ---------------------------------------------------------------------------
// Pipeline Control Panel
// ---------------------------------------------------------------------------

const CONTROL_API_URL = 'http://localhost:9000';
let pipelineStatus = {};
let pipelineMode = 'sim';
let oscSplitterEnabled = true;

async function fetchPipelineStatus() {
  try {
    const res = await fetch(`${CONTROL_API_URL}/api/status`, { method: 'GET' });
    if (!res.ok) return;
    const data = await res.json();
    pipelineStatus = data.modules || {};
    pipelineMode = data.mode || 'stopped';
    updatePipelineUI();
  } catch (err) {
    // Control server not running — show offline
    const logEl = document.getElementById('pipeline-log');
    if (logEl && logEl.children.length === 1) {
      logEl.innerHTML = '<div class="log-line" style="color:#f00">Control server offline (port 9000)</div>';
    }
  }
}

async function sendPipelineCommand(action, moduleId = null) {
  try {
    const payload = { action };
    if (moduleId) payload.module = moduleId;
    const res = await fetch(`${CONTROL_API_URL}/api/cmd`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!data.success) {
      console.error('[Pipeline] Command failed:', data.error);
    }
    // Refresh status after command
    setTimeout(fetchPipelineStatus, 500);
  } catch (err) {
    console.error('[Pipeline] API error:', err);
  }
}

function updatePipelineUI() {
  // Update mode buttons
  const btnSim = document.getElementById('btn-mode-sim');
  const btnReal = document.getElementById('btn-mode-real');
  if (btnSim && btnReal) {
    btnSim.classList.toggle('active', pipelineMode === 'sim');
    btnReal.classList.toggle('active', pipelineMode === 'real');
  }

  // Update OSC splitter buttons
  const btnOscOn = document.getElementById('btn-osc-on');
  const btnOscOff = document.getElementById('btn-osc-off');
  if (btnOscOn && btnOscOff) {
    const bridgeStatus = pipelineStatus['osc_bridge']?.status;
    const isOn = bridgeStatus === 'running';
    btnOscOn.classList.toggle('active', isOn);
    btnOscOff.classList.toggle('active', !isOn);
  }

  // Update module statuses
  const moduleOrder = ['lsl_source', 'bandpower', 'intersync', 'osc_bridge', 'http_server'];
  for (const modId of moduleOrder) {
    const dot = document.getElementById(`dot-${modId}`);
    if (!dot) continue;
    const info = pipelineStatus[modId];
    if (!info) {
      dot.className = 'status-dot status-stopped';
      continue;
    }
    dot.className = 'status-dot';
    if (info.status === 'running') dot.classList.add('status-running');
    else if (info.status === 'error') dot.classList.add('status-error');
    else dot.classList.add('status-stopped');
  }

  // Update log area with latest log lines
  const logEl = document.getElementById('pipeline-log');
  if (logEl) {
    let allLogs = [];
    for (const modId of moduleOrder) {
      const info = pipelineStatus[modId];
      if (info?.log?.length) {
        const name = modId.replace('_', ' ').toUpperCase();
        info.log.slice(-2).forEach(line => {
          allLogs.push(`[${name}] ${line}`);
        });
      }
    }
    if (allLogs.length > 0) {
      logEl.innerHTML = allLogs.slice(-5).map(l =>
        `<div class="log-line">${l.substring(0, 55)}${l.length > 55 ? '...' : ''}</div>`
      ).join('');
    }
  }
}

// Global functions for HTML onclick handlers
window.setMode = (mode) => {
  pipelineMode = mode;
  sendPipelineCommand('set_mode').then(() => {
    // After setting mode, update button visuals immediately
    const btnSim = document.getElementById('btn-mode-sim');
    const btnReal = document.getElementById('btn-mode-real');
    if (btnSim && btnReal) {
      btnSim.classList.toggle('active', mode === 'sim');
      btnReal.classList.toggle('active', mode === 'real');
    }
  });
};

window.setOscSplitter = (enabled) => {
  if (enabled) {
    sendPipelineCommand('start_module', 'osc_bridge');
  } else {
    sendPipelineCommand('stop_module', 'osc_bridge');
  }
};

window.cmdModule = (moduleId, action) => {
  const fullAction = action === 'start' ? 'start_module' : 'stop_module';
  sendPipelineCommand(fullAction, moduleId);
};

window.cmdMaster = (action) => {
  sendPipelineCommand(action);
};

// Start polling
setInterval(fetchPipelineStatus, 2000);
fetchPipelineStatus();

// ---------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------

init().catch(console.error);
