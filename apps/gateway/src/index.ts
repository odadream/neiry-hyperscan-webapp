#!/usr/bin/env node
// Neiry Gateway — Unified data bridge: LSL + OSC → WebSocket

import { LSLInletManager } from './lsl-inlet.js';
import { OSCListener } from './osc-listener.js';
import { GatewayWebSocketServer } from './websocket-server.js';
import { SystemMonitor } from './system-monitor.js';
import { Unifier } from './unifier.js';
import { CommandExecutor } from './command-executor.js';
import { HealthReporter } from './health-reporter.js';
import { GatewayDegradationController } from './gateway-degradation.js';
import { CycleRecorder } from './cycle-recorder.js';

const WS_PORT = Number(process.env.GATEWAY_WS_PORT) || 8081;
const OSC_PORT = Number(process.env.GATEWAY_OSC_PORT) || 7002;
// G-A: feature flag. Default false to preserve legacy behaviour for any
// untouched OSC/WS client; start-services.ps1 sets it to true so the
// bundled dashboard always sees td.frame.v1.
const FRAME_MODE = parseBool(process.env.GATEWAY_V2_FRAME_MODE, false);
const FRAME_RATE_HZ = Number(process.env.GATEWAY_FRAME_RATE_HZ) || 30;
/** Key for `td.frame.v1.sync` — align with DSP OSC / `config.json` `sync.metrics`. */
const TD_FRAME_SYNC_METRIC =
  process.env.GATEWAY_TD_FRAME_SYNC_METRIC?.trim() || 'rhythm_match';

function parseBool(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined) return fallback;
  const v = value.trim().toLowerCase();
  if (v === '1' || v === 'true' || v === 'yes' || v === 'on') return true;
  if (v === '0' || v === 'false' || v === 'no' || v === 'off') return false;
  return fallback;
}

async function main() {
  console.log('╔══════════════════════════════════════════╗');
  console.log('║  Neiry Gateway v2.0.0                    ║');
  console.log('║  LSL + OSC → WebSocket                   ║');
  console.log('╚══════════════════════════════════════════╝');
  console.log(`[Config] WS port=${WS_PORT}, OSC port=${OSC_PORT}`);
  const autoDegrade = parseBool(process.env.GATEWAY_AUTO_DEGRADE, FRAME_MODE);
  console.log(
    `[Config] frameMode=${FRAME_MODE} rate=${FRAME_RATE_HZ}Hz ` +
      `tdFrameSyncMetric=${TD_FRAME_SYNC_METRIC} autoDegrade=${autoDegrade}`,
  );
  if (parseBool(process.env.GATEWAY_OSC_COMPACT_MODE, false)) {
    console.log(
      '[Config] GATEWAY_OSC_COMPACT_MODE=true — run DSP with same env or osc.compact_gateway so Gateway receives /neiry/compact/v1.',
    );
  }

  // WebSocket server
  const wss = new GatewayWebSocketServer(WS_PORT);
  wss.start();

  const cycleRecorder = CycleRecorder.fromEnv();
  if (cycleRecorder) {
    await cycleRecorder.start();
    wss.onUiEvent = (msg) => {
      void cycleRecorder.ingestUiEvent(msg);
    };
  }

  // Command executor — handles dashboard control buttons
  const executor = new CommandExecutor();

  // Unifier — merges all data sources
  const unifier = new Unifier(wss, executor, {
    frameMode: FRAME_MODE,
    frameRateHz: FRAME_RATE_HZ,
    frameSyncMetric: TD_FRAME_SYNC_METRIC,
    cycleRecorder,
  });
  executor.setIngressSnapshotProvider(() => unifier.getIngressSnapshot());
  unifier.start();

  // Send current state to new dashboard clients
  wss.onConnect = (ws) => unifier.sendSnapshot(ws);

  // Forward commands from dashboard
  wss.onCommand = (msg) => unifier.onCommand(msg);
  wss.onBridgeEvent = (ctx) => unifier.onBridgeEvent(ctx);

  // LSL inlet — raw EEG (optional: skip in automated G-A smoke / headless gates
  // where OSC-only ingress is enough — LSL child processes can starve the
  // Node event loop and drag FrameClock below target fps).
  const lsl = new LSLInletManager((deviceId, sample) => {
    unifier.onEEGSample(deviceId, sample);
  });
  const skipLsl = process.env.GATEWAY_SKIP_LSL === '1' || process.env.GATEWAY_SKIP_LSL === 'true';
  if (skipLsl) {
    console.log('[LSL] Skipped (GATEWAY_SKIP_LSL=true) — OSC + WS only');
  } else {
    await lsl.start();
  }

  // OSC listener — bandpower, battery, sync
  const osc = new OSCListener(
    OSC_PORT,
    (msg) => {
      unifier.onOSCMessage(msg);
    },
    {
      onBatchStart: () => unifier.oscBatchStart(),
      onBatchEnd: () => unifier.oscBatchEnd(),
    },
  );
  osc.start();

  // System monitor — CLI process, adapters (optional: skip in headless gates —
  // the first poll can block the event loop for seconds via execSync/curl).
  const skipSysmon =
    process.env.GATEWAY_SKIP_SYSTEM_MONITOR === '1' ||
    process.env.GATEWAY_SKIP_SYSTEM_MONITOR === 'true';
  const sysmon = new SystemMonitor();
  sysmon.onUpdate = (status) => unifier.onSystemStatus(status);
  if (skipSysmon) {
    console.log('[System] monitor skipped (GATEWAY_SKIP_SYSTEM_MONITOR=true)');
  } else {
    sysmon.start();
  }

  // G-C: HealthReporter — periodic gateway.health.v1 + JSONL run log.
  const skipHealth = parseBool(process.env.GATEWAY_SKIP_HEALTH, false);
  const healthIntervalMs = Number(process.env.GATEWAY_HEALTH_INTERVAL_MS) || 1000;
  const healthLogDir = process.env.GATEWAY_HEALTH_LOG_DIR ?? undefined;
  const degradationCtl =
    !skipHealth && FRAME_MODE && autoDegrade
      ? new GatewayDegradationController(unifier, {
          nominalFps: FRAME_RATE_HZ,
          enabled: true,
        })
      : null;

  const reporter = skipHealth
    ? null
    : new HealthReporter(unifier.getFrameClock(), unifier, wss, skipSysmon ? null : sysmon, {
        intervalMs: healthIntervalMs,
        logDir: healthLogDir,
        degradation: degradationCtl,
        getOscIngress: () => ({
          listenPort: OSC_PORT,
          ...osc.getIngressStats(),
        }),
      });
  if (reporter) {
    await reporter.start();
  } else {
    console.log('[HealthReporter] skipped (GATEWAY_SKIP_HEALTH=true)');
  }

  // Graceful shutdown
  const shutdown = () => {
    console.log('\n[Gateway] Shutting down...');
    void reporter?.stop();
    lsl.stop();
    osc.stop();
    if (!skipSysmon) sysmon.stop();
    unifier.stop();
    wss.stop();
    void cycleRecorder?.stop();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  console.log('[Gateway] All services started. Press Ctrl+C to exit.');
}

main().catch((err) => {
  console.error('[Gateway] Fatal error:', err);
  process.exit(1);
});
