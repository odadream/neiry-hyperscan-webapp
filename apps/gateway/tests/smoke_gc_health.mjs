#!/usr/bin/env node
// G-C smoke test — verify Gateway emits gateway.health.v1 at ~configured rate
// and writes one JSONL line per emit to var/logs/gateway/run-*.jsonl.
//
// Usage:
//   node apps/gateway/tests/smoke_gc_health.mjs \
//       --url ws://127.0.0.1:8081 --duration 8 --min-msgs 5
//   --log-dir <path>     also assert that ≥ min-msgs lines exist in newest run-*.jsonl
//
// Exit codes: 0 = PASS, 1 = assertion failure, 2 = connection / setup failure.

import WebSocket from 'ws';
import process from 'node:process';
import { readdir, readFile, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';

function parseArgs(argv) {
  const args = {
    url: 'ws://127.0.0.1:8081',
    duration: 8,
    minMsgs: 5,
    logDir: null,
  };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    const next = argv[i + 1];
    switch (a) {
      case '--url': args.url = next; i++; break;
      case '--duration': args.duration = Number(next); i++; break;
      case '--min-msgs': args.minMsgs = Number(next); i++; break;
      case '--log-dir': args.logDir = next; i++; break;
      case '--help':
      case '-h':
        console.log('Usage: node smoke_gc_health.mjs [--url ws://host:port] [--duration 8] [--min-msgs 5] [--log-dir <path>]');
        process.exit(0);
        break;
      default:
        console.error(`[smoke_gc] unknown arg: ${a}`);
        process.exit(2);
    }
  }
  return args;
}

function validateHealth(msg) {
  if (msg.type !== 'gateway.health.v1') return 'wrong type';
  if (typeof msg.ts !== 'number') return 'ts not number';
  if (typeof msg.uptimeMs !== 'number') return 'uptimeMs not number';
  if (!msg.fps || typeof msg.fps.target !== 'number') return 'fps.target missing';
  if (typeof msg.fps.actual !== 'number') return 'fps.actual missing';
  if (typeof msg.fps.jitterMs !== 'number') return 'fps.jitterMs missing';
  if (typeof msg.fps.ticks !== 'number') return 'fps.ticks missing';
  if (!msg.ws || typeof msg.ws.clientCount !== 'number') return 'ws.clientCount missing';
  if (typeof msg.ws.maxBufferedBytes !== 'number') return 'ws.maxBufferedBytes missing';
  if (typeof msg.ws.queuedP1 !== 'number') return 'ws.queuedP1 missing';
  if (typeof msg.ws.queuedP2 !== 'number') return 'ws.queuedP2 missing';
  if (!msg.qos || typeof msg.qos.p0Dropped !== 'number') return 'qos.p0Dropped missing';
  if (typeof msg.qos.p2Dropped !== 'number') return 'qos.p2Dropped missing';
  if (typeof msg.qos.p1Coalesced !== 'number') return 'qos.p1Coalesced missing';
  if (!Array.isArray(msg.devices)) return 'devices not array';
  if (!Array.isArray(msg.espNodes)) return 'espNodes not array';
  if (msg.mode !== 'normal' && msg.mode !== 'degraded') return 'mode invalid';
  if (msg.fps.target <= 0) return 'fps.target must be > 0';
  const d = msg.degradation;
  if (!d || typeof d.active !== 'boolean') return 'degradation.active missing';
  if (typeof d.nominalFpsTarget !== 'number') return 'degradation.nominalFpsTarget missing';
  if (typeof d.effectiveFrameRateHz !== 'number') return 'degradation.effectiveFrameRateHz missing';
  return null;
}

async function findNewestRunFile(dir) {
  const abs = resolve(dir);
  const entries = await readdir(abs);
  const candidates = entries.filter((e) => e.startsWith('run-') && e.endsWith('.jsonl'));
  if (candidates.length === 0) return null;
  let newest = null;
  let newestMtime = 0;
  for (const c of candidates) {
    const p = join(abs, c);
    const s = await stat(p);
    if (s.mtimeMs > newestMtime) {
      newestMtime = s.mtimeMs;
      newest = p;
    }
  }
  return newest;
}

async function main() {
  const args = parseArgs(process.argv);
  console.log(`[smoke_gc] connecting to ${args.url} ...`);

  const ws = new WebSocket(args.url);
  const opened = await new Promise((resolveP) => {
    ws.once('open', () => resolveP(true));
    ws.once('error', () => resolveP(false));
    setTimeout(() => resolveP(false), 5000);
  });
  if (!opened) {
    console.error(`[smoke_gc] FAIL: could not connect to ${args.url} within 5 s`);
    process.exit(2);
  }
  console.log('[smoke_gc] connected');

  let healthCount = 0;
  let shapeError = null;
  let lastFps = null;
  let modeSeen = new Set();

  ws.on('message', (data) => {
    let msg;
    try { msg = JSON.parse(data.toString()); } catch { return; }
    if (msg.type !== 'gateway.health.v1') return;
    const err = validateHealth(msg);
    if (err && !shapeError) shapeError = err;
    healthCount += 1;
    lastFps = msg.fps;
    modeSeen.add(msg.mode);
  });

  await new Promise((resolveP) => setTimeout(resolveP, args.duration * 1000));
  ws.close();

  console.log(
    `[smoke_gc] received=${healthCount} (over ${args.duration}s), ` +
      `lastFps=${lastFps ? `${lastFps.actual}/${lastFps.target} jitter=${lastFps.jitterMs}ms` : 'n/a'}, ` +
      `modes=[${Array.from(modeSeen).join(',')}]`,
  );

  let failed = false;
  if (shapeError) {
    console.error(`[smoke_gc] FAIL: payload shape: ${shapeError}`);
    failed = true;
  }
  if (healthCount < args.minMsgs) {
    console.error(`[smoke_gc] FAIL: received ${healthCount} < min-msgs ${args.minMsgs}`);
    failed = true;
  }

  if (args.logDir) {
    try {
      const newest = await findNewestRunFile(args.logDir);
      if (!newest) {
        console.error(`[smoke_gc] FAIL: no run-*.jsonl in ${args.logDir}`);
        failed = true;
      } else {
        const content = await readFile(newest, 'utf-8');
        const lines = content.split('\n').filter((l) => l.trim().length > 0);
        let parsedOk = 0;
        for (const line of lines) {
          try {
            const obj = JSON.parse(line);
            if (obj && obj.type === 'gateway.health.v1') parsedOk += 1;
          } catch {
            // ignore parse errors
          }
        }
        console.log(`[smoke_gc] log file ${newest}: lines=${lines.length}, parsedOk=${parsedOk}`);
        if (parsedOk < args.minMsgs) {
          console.error(`[smoke_gc] FAIL: log has ${parsedOk} valid lines < min-msgs ${args.minMsgs}`);
          failed = true;
        }
      }
    } catch (err) {
      console.error(`[smoke_gc] FAIL: log dir check error: ${err}`);
      failed = true;
    }
  }

  if (failed) {
    process.exit(1);
  }
  console.log('[smoke_gc] PASS');
  process.exit(0);
}

main().catch((err) => {
  console.error('[smoke_gc] uncaught error:', err);
  process.exit(2);
});
