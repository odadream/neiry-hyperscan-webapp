#!/usr/bin/env node
/**
 * One-shot Gateway WebSocket snapshot: connected/streaming state + battery % if known.
 *
 * Battery appears only when something feeds Gateway (OSC /neiry/status/…/battery,
 * compact bridge payload with bat/battery, etc.). ESP32 EEG path often has no SOC.
 *
 * Usage (repo root, Gateway up):
 *   node scripts/gateway-device-battery-snapshot.cjs
 *   node scripts/gateway-device-battery-snapshot.cjs ws://127.0.0.1:8081 --wait-ms 4000
 */
'use strict';

const WebSocket = require('ws');

function parseArgs(argv) {
  let url = 'ws://127.0.0.1:8081';
  let waitMs = 3000;
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === '--wait-ms' && argv[i + 1]) {
      waitMs = Math.max(500, parseInt(argv[++i], 10) || waitMs);
    } else if (!argv[i].startsWith('--')) {
      url = argv[i];
    }
  }
  return { url, waitMs };
}

const { url, waitMs } = parseArgs(process.argv);
const devices = new Map();

/** @param {string|undefined} id @param {Record<string, unknown>} patch */
function merge(id, patch) {
  if (!id || typeof id !== 'string') return;
  const cur = devices.get(id) || {};
  devices.set(id, { ...cur, ...patch });
}

function printTable() {
  const rows = [...devices.entries()].sort(([a], [b]) => a.localeCompare(b));
  if (rows.length === 0) {
    console.log('No device.* / td.frame.v1 status seen (empty Gateway state or connect failed).');
    return;
  }
  console.log(`${'deviceId'.padEnd(19)} ${'state'.padEnd(14)} ${'battery'.padEnd(10)} module src`);
  for (const [id, d] of rows) {
    const bat =
      d.battery !== undefined && d.battery !== null ? `${String(d.battery)}%` : '(unknown)';
    const mid = d.moduleId != null ? String(d.moduleId) : '';
    const src = d.source != null ? String(d.source) : '';
    console.log(
      `${id.slice(0, 18).padEnd(19)} ${String(d.state ?? '').padEnd(14)} ${bat.padEnd(10)} ${mid} ${src}`,
    );
  }
}

const ws = new WebSocket(url);
let timer;

ws.on('message', (raw) => {
  let msg;
  try {
    msg = JSON.parse(Buffer.from(raw).toString('utf8'));
  } catch {
    return;
  }
  const t = msg.type;
  if (t === 'device.state') {
    merge(msg.deviceId, {
      state: msg.state,
      moduleId: msg.moduleId,
      source: msg.source,
    });
  }
  if (t === 'device.battery') {
    merge(msg.deviceId, { battery: msg.level });
  }
  if (t === 'device.info') {
    merge(msg.deviceId, { name: msg.name, serial: msg.serial });
  }
  if (t === 'td.frame.v1' && Array.isArray(msg.statusDelta)) {
    for (const e of msg.statusDelta) {
      merge(e.id, {
        state: e.state,
        battery: e.battery,
        moduleId: e.moduleId,
        source: e.source,
      });
    }
  }
});

ws.on('open', () => {
  timer = setTimeout(() => {
    ws.close();
  }, waitMs);
});

ws.on('close', () => {
  if (timer) clearTimeout(timer);
  printTable();
});

ws.on('error', (err) => {
  console.error(`WebSocket error (${url}): ${err.message}`);
  process.exitCode = 1;
});
