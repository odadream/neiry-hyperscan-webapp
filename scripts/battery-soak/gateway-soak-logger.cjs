/**
 * Gateway WebSocket soak logger — NDJSON append for overnight battery/stream tests.
 *
 * Headband SOC is not present on each ESP32 EEG notify in current firmware; use
 * device.stats (throttled) as a streaming proxy; device.battery when OSC/CLI fills it.
 *
 * Run from apps/gateway so `require('ws')` resolves:
 *   cd apps/gateway && node ../../scripts/battery-soak/gateway-soak-logger.cjs --out <path>
 *
 * Env: GATEWAY_WS, STATS_INTERVAL_MS (default 60000)
 */
'use strict';

const fs = require('fs');
const path = require('path');
const WebSocket = require('ws');

function parseArgs(argv) {
  let out = '';
  let url = process.env.GATEWAY_WS || 'ws://127.0.0.1:8081';
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === '--out' && argv[i + 1]) {
      out = argv[++i];
    } else if (argv[i] === '--url' && argv[i + 1]) {
      url = argv[++i];
    }
  }
  return { out, url };
}

const { out, url } = parseArgs(process.argv);
if (!out) {
  console.error(
    'Usage: (from apps/gateway) node ../../scripts/battery-soak/gateway-soak-logger.cjs --out <path.ndjson> [--url ws://127.0.0.1:8081]',
  );
  process.exit(2);
}

const statsIntervalMs = Math.max(
  1000,
  parseInt(process.env.STATS_INTERVAL_MS || '60000', 10) || 60000,
);
fs.mkdirSync(path.dirname(out), { recursive: true });

/** @type {Map<string, number>} */
const lastStatsLogMs = new Map();

function appendRecord(rec) {
  fs.appendFileSync(out, `${JSON.stringify(rec)}\n`, { encoding: 'utf8' });
}

appendRecord({
  iso: new Date().toISOString(),
  msg: {
    type: '_session',
    gatewayWs: url,
    statsIntervalMs,
  },
});

const ws = new WebSocket(url);

ws.on('open', () => {
  appendRecord({
    iso: new Date().toISOString(),
    msg: { type: '_ws_open' },
  });
});

ws.on('message', (data) => {
  /** @type {Record<string, unknown>} */
  let msg;
  try {
    msg = JSON.parse(data.toString());
  } catch {
    return;
  }
  const iso = new Date().toISOString();
  const t = typeof msg.type === 'string' ? msg.type : '';

  if (
    t === 'device.state' ||
    t === 'device.battery' ||
    t === 'esp32.error' ||
    t === 'command.ack'
  ) {
    appendRecord({ iso, msg });
    return;
  }

  if (t === 'esp32.event') {
    const evt = msg.event;
    if (evt && typeof evt === 'object') {
      const et = /** @type {{ type?: string }} */ (evt).type;
      if (
        et === 'device.disconnected' ||
        et === 'error' ||
        et === 'diag.alert' ||
        et === 'diag.recovery'
      ) {
        appendRecord({ iso, msg });
      }
    }
    return;
  }

  if (t === 'device.stats' && typeof msg.deviceId === 'string') {
    const deviceId = msg.deviceId.toLowerCase();
    const now = Date.now();
    const last = lastStatsLogMs.get(deviceId) || 0;
    if (now - last < statsIntervalMs) return;
    lastStatsLogMs.set(deviceId, now);
    appendRecord({
      iso,
      msg: {
        type: 'device.stats',
        deviceId: msg.deviceId,
        packetsReceived: msg.packetsReceived,
        packetsLost: msg.packetsLost,
        packetLossPercent: msg.packetLossPercent,
        effectiveSampleRate: msg.effectiveSampleRate,
      },
    });
  }
});

ws.on('error', (err) => {
  appendRecord({
    iso: new Date().toISOString(),
    msg: { type: '_ws_error', message: String(err.message) },
  });
});

ws.on('close', (code, reason) => {
  appendRecord({
    iso: new Date().toISOString(),
    msg: {
      type: '_ws_close',
      code,
      reason: reason?.toString() || '',
    },
  });
});
