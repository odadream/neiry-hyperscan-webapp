#!/usr/bin/env node
// Neiry Gateway — Unified data bridge: LSL + OSC → WebSocket

import { LSLInletManager } from './lsl-inlet.js';
import { OSCListener } from './osc-listener.js';
import { GatewayWebSocketServer } from './websocket-server.js';
import { SystemMonitor } from './system-monitor.js';
import { Unifier } from './unifier.js';
import { CommandExecutor } from './command-executor.js';

const WS_PORT = Number(process.env.GATEWAY_WS_PORT) || 8081;
const OSC_PORT = Number(process.env.GATEWAY_OSC_PORT) || 7002;

async function main() {
  console.log('╔══════════════════════════════════════════╗');
  console.log('║  Neiry Gateway v1.0.0                    ║');
  console.log('║  LSL + OSC → WebSocket                   ║');
  console.log('╚══════════════════════════════════════════╝');
  console.log(`[Config] WS port=${WS_PORT}, OSC port=${OSC_PORT}`);

  // WebSocket server
  const wss = new GatewayWebSocketServer(WS_PORT);
  wss.start();

  // Command executor — handles dashboard control buttons
  const executor = new CommandExecutor();

  // Unifier — merges all data sources
  const unifier = new Unifier(wss, executor);
  unifier.start();

  // Send current state to new dashboard clients
  wss.onConnect = (ws) => unifier.sendSnapshot(ws);

  // Forward commands from dashboard
  wss.onCommand = (msg) => unifier.onCommand(msg);
  wss.onBridgeEvent = (event) => unifier.onBridgeEvent(event);

  // LSL inlet — raw EEG
  const lsl = new LSLInletManager((deviceId, sample) => {
    unifier.onEEGSample(deviceId, sample);
  });
  await lsl.start();

  // OSC listener — bandpower, battery, sync
  const osc = new OSCListener(OSC_PORT, (msg) => {
    unifier.onOSCMessage(msg);
  });
  osc.start();

  // System monitor — CLI process, adapters
  const sysmon = new SystemMonitor();
  sysmon.onUpdate = (status) => unifier.onSystemStatus(status);
  sysmon.start();

  // Graceful shutdown
  const shutdown = () => {
    console.log('\n[Gateway] Shutting down...');
    lsl.stop();
    osc.stop();
    sysmon.stop();
    unifier.stop();
    wss.stop();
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
