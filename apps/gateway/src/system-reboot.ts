// G-D D-7: orchestrated system reboot — DSP session stop, CLI disconnect-all,
// ESP32 bridge DTR pulse(s), wait, BLE rescan hint via IPC.

import type { CommandExecutor } from './command-executor.js';
import type { GatewayWebSocketServer } from './websocket-server.js';

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

function parseBridgeRebootUrls(): string[] {
  const raw = process.env.SYSTEM_REBOOT_BRIDGE_URLS?.trim();
  if (raw) {
    return raw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
  }
  const port = process.env.ESP32_CONTROL_PORT?.trim() || '18777';
  return [`http://127.0.0.1:${port}/reboot`];
}

export async function runSystemReboot(
  wss: GatewayWebSocketServer,
  executor: CommandExecutor,
): Promise<void> {
  const TOTAL = 6;
  const emit = (step: number, message: string, ok: boolean, done: boolean): void => {
    wss.broadcast({
      type: 'system.reboot.status.v1',
      step,
      totalSteps: TOTAL,
      message,
      ok,
      done,
      ts: Date.now(),
    });
  };

  try {
    emit(1, 'Stopping DSP session…', true, false);
    const r1 = await executor.relayDspPost('/api/session/stop', {});
    if (!r1.success) {
      emit(1, `DSP stop: ${r1.message}`, false, false);
    }

    emit(2, 'Disconnecting all headsets (CLI)…', true, false);
    const r2 = await executor.relayCliBroadcast('disconnect_all');
    if (!r2.success) {
      emit(2, `CLI disconnect_all: ${r2.message}`, false, false);
    }

    emit(3, 'Pulsing bridge DTR (ESP32 reset)…', true, false);
    const urls = parseBridgeRebootUrls();
    for (const url of urls) {
      try {
        const resp = await fetch(url, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ pulseMs: 50 }),
          signal: AbortSignal.timeout(8000),
        });
        if (!resp.ok) {
          emit(3, `Bridge reboot HTTP ${resp.status} @ ${url}`, false, false);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        emit(3, `Bridge reboot failed @ ${url}: ${msg}`, false, false);
      }
    }

    emit(4, 'Waiting 5s for firmware boot…', true, false);
    await sleep(5000);

    emit(5, 'Refreshing BLE scan (CLI)…', true, false);
    const r5 = await executor.relayCliBroadcast('ble_rescan');
    if (!r5.success) {
      emit(5, `ble_rescan: ${r5.message}`, false, false);
    }

    emit(6, 'Reboot sequence complete', true, true);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    emit(6, msg, false, true);
  }
}
