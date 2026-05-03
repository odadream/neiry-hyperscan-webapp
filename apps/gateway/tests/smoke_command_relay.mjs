#!/usr/bin/env node
// G-D D-3 smoke test — verify scoped command relay end-to-end.
//
// Connects to a running Gateway (default ws://127.0.0.1:8081), sends each
// scoped command in turn, and asserts a `command.ack` comes back within
// the timeout. The acks must echo the correlation id and the scope.
//
// What we *do not* assert here:
//   * that the action succeeded on the backend (e.g. session.start works
//     only when DSP control_server is running). Use --require-success to
//     additionally fail if any ack reports status != 'success'.
//   * the JSONL payload of session.status.v1 — covered in D-4 smoke.
//
// Usage:
//   node apps/gateway/tests/smoke_command_relay.mjs [--url ws://host:port]
//       [--timeout-ms 5000] [--require-success]

import WebSocket from 'ws';
import process from 'node:process';

function parseArgs(argv) {
  const args = {
    url: 'ws://127.0.0.1:8081',
    timeoutMs: 5000,
    requireSuccess: false,
  };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    const next = argv[i + 1];
    switch (a) {
      case '--url': args.url = next; i++; break;
      case '--timeout-ms': args.timeoutMs = Number(next); i++; break;
      case '--require-success': args.requireSuccess = true; break;
      case '--help':
      case '-h':
        console.log('Usage: node smoke_command_relay.mjs [--url ws://host:port] [--timeout-ms 5000] [--require-success]');
        process.exit(0);
        break;
      default:
        console.error(`[smoke_d3] unknown arg: ${a}`);
        process.exit(2);
    }
  }
  return args;
}

const COMMANDS = [
  { scope: 'session', action: 'start' },
  { scope: 'session', action: 'stop' },
  { scope: 'calibration', action: 'start', deviceId: '1' },
  { scope: 'system', action: 'reboot' },
];

async function main() {
  const args = parseArgs(process.argv);
  console.log(`[smoke_d3] connecting to ${args.url}`);

  const ws = new WebSocket(args.url);
  const opened = await new Promise((resolve) => {
    ws.once('open', () => resolve(true));
    ws.once('error', () => resolve(false));
    setTimeout(() => resolve(false), 5000);
  });
  if (!opened) {
    console.error(`[smoke_d3] FAIL: cannot connect to ${args.url}`);
    process.exit(2);
  }
  console.log('[smoke_d3] connected');

  const pending = new Map();
  ws.on('message', (data) => {
    let msg;
    try { msg = JSON.parse(data.toString()); } catch { return; }
    if (msg.type !== 'command.ack') return;
    if (typeof msg.id !== 'string') return;
    const slot = pending.get(msg.id);
    if (!slot) return;
    clearTimeout(slot.timeout);
    pending.delete(msg.id);
    slot.resolve(msg);
  });

  let failed = false;
  for (const cmd of COMMANDS) {
    const id = `c-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const payload = { type: 'command', id, ...cmd };
    const ack = await new Promise((resolve) => {
      const timeout = setTimeout(() => {
        pending.delete(id);
        resolve(null);
      }, args.timeoutMs);
      pending.set(id, { resolve, timeout });
      ws.send(JSON.stringify(payload));
    });

    if (!ack) {
      console.error(`[smoke_d3] FAIL: timeout for ${cmd.scope}/${cmd.action}`);
      failed = true;
      continue;
    }
    if (ack.action !== cmd.action) {
      console.error(`[smoke_d3] FAIL: ack.action mismatch for ${cmd.scope}/${cmd.action}: got ${ack.action}`);
      failed = true;
      continue;
    }
    if (ack.scope && ack.scope !== cmd.scope) {
      console.error(`[smoke_d3] FAIL: ack.scope mismatch for ${cmd.scope}/${cmd.action}: got ${ack.scope}`);
      failed = true;
      continue;
    }
    const ok = ack.status === 'success';
    console.log(`[smoke_d3] ${cmd.scope}/${cmd.action} -> ${ack.status}: ${ack.message}`);
    if (args.requireSuccess && !ok) {
      console.error(`[smoke_d3] FAIL: ${cmd.scope}/${cmd.action} not success`);
      failed = true;
    }
  }

  ws.close();
  if (failed) process.exit(1);
  console.log('[smoke_d3] PASS');
  process.exit(0);
}

main().catch((err) => {
  console.error('[smoke_d3] uncaught error:', err);
  process.exit(2);
});
