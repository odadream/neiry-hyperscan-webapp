#!/usr/bin/env node
/**
 * G-D D-8: shallow-validate Dashboard v3 WebSocket message shapes when they appear.
 *
 * Connects to Gateway (default ws://127.0.0.1:8081), listens for `windowMs`,
 * and checks any v3 contract messages against minimal field presence.
 *
 * Usage:
 *   node apps/gateway/tests/smoke_dashboard_v3_protocol.mjs [--url ws://host:port] [--window-ms 6000]
 */

import WebSocket from 'ws';
import process from 'node:process';

function parseArgs(argv) {
  const args = { url: 'ws://127.0.0.1:8081', windowMs: 6000 };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    const next = argv[i + 1];
    if (a === '--url') {
      args.url = next;
      i++;
    } else if (a === '--window-ms') {
      args.windowMs = Number(next);
      i++;
    } else if (a === '--help' || a === '-h') {
      console.log(
        'Usage: node smoke_dashboard_v3_protocol.mjs [--url ws://127.0.0.1:8081] [--window-ms 6000]',
      );
      process.exit(0);
    } else {
      console.error(`[smoke_d8] unknown arg: ${a}`);
      process.exit(2);
    }
  }
  return args;
}

const V3_TYPES = new Set([
  'device.quality.v1',
  'device.artifacts.v1',
  'device.impedance.v1',
  'session.status.v1',
  'calibration.status.v1',
  'system.reboot.status.v1',
  'sync.matrix.v1',
]);

function validate(msg) {
  const t = msg.type;
  switch (t) {
    case 'device.quality.v1':
      if (typeof msg.deviceId !== 'string') return 'deviceId';
      if (!msg.channels || typeof msg.channels !== 'object') return 'channels';
      if (typeof msg.notOnHead !== 'boolean') return 'notOnHead';
      if (typeof msg.ts !== 'number') return 'ts';
      break;
    case 'device.artifacts.v1':
      if (typeof msg.deviceId !== 'string') return 'deviceId';
      if (!Array.isArray(msg.events)) return 'events';
      break;
    case 'device.impedance.v1':
      if (typeof msg.deviceId !== 'string') return 'deviceId';
      if (!msg.channels || typeof msg.channels !== 'object') return 'channels';
      if (typeof msg.ts !== 'number') return 'ts';
      break;
    case 'session.status.v1':
      if (!('sessionId' in msg)) return 'sessionId';
      if (typeof msg.recording !== 'boolean') return 'recording';
      if (!Array.isArray(msg.devices)) return 'devices';
      if (typeof msg.ts !== 'number') return 'ts';
      break;
    case 'calibration.status.v1':
      if (typeof msg.deviceId !== 'string') return 'deviceId';
      if (typeof msg.state !== 'string') return 'state';
      if (typeof msg.progress !== 'number') return 'progress';
      if (typeof msg.ts !== 'number') return 'ts';
      break;
    case 'system.reboot.status.v1':
      if (typeof msg.step !== 'number') return 'step';
      if (typeof msg.totalSteps !== 'number') return 'totalSteps';
      if (typeof msg.message !== 'string') return 'message';
      if (typeof msg.ok !== 'boolean') return 'ok';
      if (typeof msg.done !== 'boolean') return 'done';
      if (typeof msg.ts !== 'number') return 'ts';
      break;
    case 'sync.matrix.v1':
      if (typeof msg.ts !== 'number') return 'ts';
      if (!Array.isArray(msg.metrics)) return 'metrics';
      if (!Array.isArray(msg.bands)) return 'bands';
      if (!Array.isArray(msg.pairs)) return 'pairs';
      break;
    default:
      return null;
  }
  return null;
}

async function main() {
  const args = parseArgs(process.argv);
  console.log(`[smoke_d8] connect ${args.url} (listen ${args.windowMs} ms)`);

  const ws = new WebSocket(args.url);
  const opened = await new Promise((resolve) => {
    ws.once('open', () => resolve(true));
    ws.once('error', () => resolve(false));
    setTimeout(() => resolve(false), 5000);
  });
  if (!opened) {
    console.error('[smoke_d8] FAIL: cannot connect (is Gateway running?)');
    process.exit(2);
  }

  let sawV3 = 0;
  let err = null;

  ws.on('message', (data) => {
    let msg;
    try {
      msg = JSON.parse(data.toString());
    } catch {
      return;
    }
    if (!msg || typeof msg.type !== 'string') return;
    if (!V3_TYPES.has(msg.type)) return;
    const bad = validate(msg);
    if (bad) {
      err = `${msg.type}: missing/invalid field ${bad}`;
      ws.close();
      return;
    }
    sawV3 += 1;
    console.log(`[smoke_d8] OK shape: ${msg.type}`);
  });

  const fleetId = `smoke-fleet-${Date.now()}`;
  const fleetAck = await new Promise((resolve) => {
    const deadline = setTimeout(() => {
      ws.off('message', onFleetMsg);
      resolve({ ok: false, reason: 'command.ack timeout (8s)' });
    }, 8000);
    function onFleetMsg(data) {
      let msg;
      try {
        msg = JSON.parse(data.toString());
      } catch {
        return;
      }
      if (msg?.type === 'command.ack' && msg.id === fleetId) {
        clearTimeout(deadline);
        ws.off('message', onFleetMsg);
        resolve({ ok: true, status: msg.status, message: msg.message });
      }
    }
    ws.on('message', onFleetMsg);
    ws.send(
      JSON.stringify({
        type: 'command',
        scope: 'fleet',
        action: 'fleet.stop',
        id: fleetId,
      }),
    );
  });
  if (!fleetAck.ok) {
    console.error(`[smoke_d8] FAIL: fleet command — ${fleetAck.reason}`);
    ws.close();
    process.exit(1);
  }
  console.log(
    `[smoke_d8] OK fleet.stop ack: status=${fleetAck.status} msg=${fleetAck.message ?? ''}`,
  );

  await new Promise((r) => setTimeout(r, args.windowMs));
  ws.close();

  if (err) {
    console.error(`[smoke_d8] FAIL: ${err}`);
    process.exit(1);
  }
  if (sawV3 === 0) {
    console.warn('[smoke_d8] WARN: no v3 messages in window (DSP/OSC may be offline) — exit 0');
  } else {
    console.log(`[smoke_d8] PASS (${sawV3} v3 message(s) validated)`);
  }
  process.exit(0);
}

main().catch((e) => {
  console.error('[smoke_d8] uncaught:', e);
  process.exit(2);
});
