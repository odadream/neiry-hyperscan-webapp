#!/usr/bin/env node
// G-A smoke test — verify Gateway emits td.frame.v1 at the expected rate
// and (when enforced) suppresses legacy dsp.bandpower / sync.matrix.
//
// Connects to a running Gateway on ws://127.0.0.1:8081 (override via
// --url), counts frames over --duration, asserts:
//   * frame rate >= --min-rate (default 25 Hz)
//   * frameId is monotonic
//   * shape matches docs/architecture/gateway-v2-tech-design.md §Output
//   * (default) zero legacy dsp.bandpower / sync.matrix messages received
//
// Usage::
//   node apps/gateway/tests/smoke_ga_frame.mjs \
//       --url ws://127.0.0.1:8081 --duration 10 --min-rate 25
//   node apps/gateway/tests/smoke_ga_frame.mjs --allow-legacy   # legacy mode
//
// Returns 0 on success, 1 on assertion failure, 2 on connection failure.

import WebSocket from 'ws';
import process from 'node:process';

function parseArgs(argv) {
  const args = {
    url: 'ws://127.0.0.1:8081',
    duration: 10,
    minRate: 25,
    warmup: 1,
    allowLegacy: false,
    minDevices: 1,
  };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    const next = argv[i + 1];
    switch (a) {
      case '--url': args.url = next; i++; break;
      case '--duration': args.duration = Number(next); i++; break;
      case '--min-rate': args.minRate = Number(next); i++; break;
      case '--warmup': args.warmup = Number(next); i++; break;
      case '--min-devices': args.minDevices = Number(next); i++; break;
      case '--allow-legacy': args.allowLegacy = true; break;
      case '--help':
      case '-h':
        console.log('Usage: node smoke_ga_frame.mjs [--url ws://host:port] [--duration 10] [--min-rate 25] [--warmup 1] [--allow-legacy] [--min-devices N]');
        process.exit(0);
        break;
      default:
        console.error(`[smoke_ga] unknown arg: ${a}`);
        process.exit(2);
    }
  }
  return args;
}

function validateFrame(frame) {
  if (frame.type !== 'td.frame.v1') return 'wrong type';
  if (typeof frame.frameId !== 'number') return 'frameId not number';
  if (typeof frame.ts !== 'number') return 'ts not number';
  if (typeof frame.fpsTarget !== 'number') return 'fpsTarget not number';
  if (!Array.isArray(frame.devices)) return 'devices not array';
  if (!frame.sync || !Array.isArray(frame.sync.bands) || !Array.isArray(frame.sync.pairs)) {
    return 'sync shape invalid';
  }
  if (!Array.isArray(frame.statusDelta)) return 'statusDelta not array';
  for (const d of frame.devices) {
    if (typeof d.id !== 'string') return 'device.id not string';
    for (const k of ['theta', 'alpha', 'beta', 'gamma']) {
      if (typeof d[k] !== 'number') return `device.${k} not number`;
    }
  }
  return null;
}

async function main() {
  const args = parseArgs(process.argv);
  console.log(`[smoke_ga] connecting to ${args.url} ...`);

  const ws = new WebSocket(args.url);
  const opened = await new Promise((resolve) => {
    ws.once('open', () => resolve(true));
    ws.once('error', () => resolve(false));
    setTimeout(() => resolve(false), 5000);
  });
  if (!opened) {
    console.error(`[smoke_ga] FAIL: could not connect to ${args.url} within 5 s`);
    process.exit(2);
  }
  console.log('[smoke_ga] connected');

  let frameCount = 0;
  let legacyBp = 0;
  let legacySync = 0;
  let lastFrameId = -1;
  let monotonicViolations = 0;
  let shapeError = null;
  const seenDevices = new Set();
  const start = Date.now();
  /** Wall-clock time when the measurement window opens (after first frame + warmup). */
  let measureStart = null;

  ws.on('message', (data) => {
    let msg;
    try { msg = JSON.parse(data.toString()); } catch { return; }
    const now = Date.now();
    if (msg.type === 'td.frame.v1') {
      if (measureStart === null) {
        measureStart = now + args.warmup * 1000;
      }
      if (now < measureStart) return;
      const err = validateFrame(msg);
      if (err && !shapeError) shapeError = err;
      frameCount += 1;
      if (lastFrameId >= 0 && msg.frameId <= lastFrameId) monotonicViolations += 1;
      lastFrameId = msg.frameId;
      for (const d of msg.devices) seenDevices.add(d.id);
    } else if (msg.type === 'dsp.bandpower') {
      if (measureStart !== null && now >= measureStart) legacyBp += 1;
    } else if (msg.type === 'sync.matrix') {
      if (measureStart !== null && now >= measureStart) legacySync += 1;
    }
  });

  await new Promise((resolve) => {
    const deadline = start + 120_000;
    const tick = () => {
      if (measureStart !== null && Date.now() >= measureStart + args.duration * 1000) {
        resolve();
        return;
      }
      if (Date.now() >= deadline) {
        resolve();
        return;
      }
      setTimeout(tick, 25);
    };
    tick();
  });
  ws.close();

  const rate = frameCount / args.duration;
  console.log(`[smoke_ga] frames=${frameCount} rate=${rate.toFixed(2)} Hz, devices=${seenDevices.size}, ` +
              `lastFrameId=${lastFrameId}, monotonicViolations=${monotonicViolations}, ` +
              `legacy: bp=${legacyBp} sync=${legacySync}`);

  let failed = false;
  if (shapeError) {
    console.error(`[smoke_ga] FAIL: payload shape: ${shapeError}`);
    failed = true;
  }
  if (rate < args.minRate) {
    console.error(`[smoke_ga] FAIL: rate ${rate.toFixed(2)} < min-rate ${args.minRate}`);
    failed = true;
  }
  if (monotonicViolations > 0) {
    console.error(`[smoke_ga] FAIL: ${monotonicViolations} frameId regressions`);
    failed = true;
  }
  if (seenDevices.size < args.minDevices) {
    console.error(`[smoke_ga] FAIL: saw ${seenDevices.size} unique devices, need ${args.minDevices}`);
    failed = true;
  }
  if (!args.allowLegacy && (legacyBp > 0 || legacySync > 0)) {
    console.error(`[smoke_ga] FAIL: legacy messages leaked under frame mode (bp=${legacyBp}, sync=${legacySync})`);
    failed = true;
  }

  if (failed) {
    process.exit(1);
  }
  console.log('[smoke_ga] PASS');
  process.exit(0);
}

main().catch((err) => {
  console.error('[smoke_ga] uncaught error:', err);
  process.exit(2);
});
