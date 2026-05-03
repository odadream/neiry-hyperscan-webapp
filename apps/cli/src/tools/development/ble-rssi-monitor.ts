/**
 * Live BLE RSSI table for Neiry headsets (Noble / Windows WinRT).
 * Optional battery: short GATT connect + read Neiry battery char, one device at a time.
 *
 * Do not run alongside CLI --auto (same host BLE central stack).
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import noble from '@abandonware/noble';
import type { Peripheral } from '@abandonware/noble';
import { getCharacteristicUUIDs, getDeviceByMac, parseBatteryData } from 'neiry-ble-core';

export interface BleRssiMonitorOptions {
  namePrefixes: string[];
  /** Seconds between battery GATT polls (0 = RSSI only). */
  batteryIntervalSec: number;
  /** UI refresh interval ms. */
  refreshMs: number;
}

export interface BleRssiMonitorCliArgs {
  options: BleRssiMonitorOptions;
}

const UUID_HEX = (u: string): string => u.replace(/-/g, '').toLowerCase();

function decodeNeirySerialFromManufacturer(mfg: Buffer | undefined): number | null {
  if (!mfg || mfg.length < 7) return null;
  if (mfg.readUInt16LE(0) !== 0xffff) return null;
  if (mfg[2] !== 0x08 || mfg[3] !== 0x01) return null;
  return mfg[4] | (mfg[5] << 8) | (mfg[6] << 16);
}

function matchesNamePrefixes(name: string | undefined, prefixes: string[]): boolean {
  if (!name) return false;
  return prefixes.some((p) => name.startsWith(p));
}

interface RowState {
  peripheral: Peripheral;
  id: string;
  displayName: string;
  rssi: number;
  lastAdvMs: number;
  advSerial: number | null;
  batteryPct: number | null;
  batteryErr: string | null;
  batteryUpdatedMs: number | null;
}

function formatMac(id: string): string {
  const hex = id.replace(/[^0-9a-f]/gi, '').toLowerCase();
  if (hex.length !== 12) return id;
  const parts: string[] = [];
  for (let i = 0; i < 12; i += 2) parts.push(hex.slice(i, i + 2));
  return parts.join(':');
}

/** User-assigned lab number from `DEVICE_REGISTRY.color`, not factory serial. */
function labLabel(macColon: string): string {
  const entry = getDeviceByMac(macColon);
  return entry ? String(entry.color) : '—';
}

function renderTable(rows: RowState[], now: number, batteryIntervalSec: number): string {
  const sorted = [...rows].sort((a, b) => {
    const sa = a.advSerial ?? 1e9;
    const sb = b.advSerial ?? 1e9;
    if (sa !== sb) return sa - sb;
    return b.rssi - a.rssi;
  });
  const lines: string[] = [];
  lines.push('Neiry BLE RSSI monitor (Noble) — Ctrl+C to exit');
  lines.push(
    `Battery poll: ${batteryIntervalSec > 0 ? `every ${batteryIntervalSec}s (sequential GATT)` : 'off (RSSI only)'}`,
  );
  lines.push('');
  lines.push(
    ' MAC                Lbl  Serial  Name                 RSSI   Age(ms)  Bat%  Bat note',
  );
  lines.push(
    '------------------  ---  ------  -------------------  -----  -------  ----  --------',
  );
  for (const r of sorted) {
    const mac = formatMac(r.id);
    const lbl = labLabel(mac);
    const ser = r.advSerial !== null ? String(r.advSerial).padStart(6, ' ') : '     —';
    const nm = (r.displayName || '—').slice(0, 19).padEnd(19, ' ');
    const age = now - r.lastAdvMs;
    const bat =
      r.batteryPct !== null
        ? String(r.batteryPct).padStart(4, ' ')
        : '   —';
    const note = (r.batteryErr ?? '').slice(0, 24);
    lines.push(
      `${mac.padEnd(18, ' ')}  ${lbl.padEnd(3, ' ')}  ${ser}  ${nm}  ${String(r.rssi).padStart(5, ' ')}  ${String(age).padStart(7, ' ')}  ${bat}  ${note}`,
    );
  }
  if (sorted.length === 0) {
    lines.push('(no matching advertisements yet — check headset power / prefix)');
  }
  return lines.join('\n');
}

let batteryPollInFlight = false;

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

async function waitPoweredOn(): Promise<void> {
  if (noble._state === 'poweredOn') return;
  await new Promise<void>((resolve, reject) => {
    const to = setTimeout(() => {
      noble.removeListener('stateChange', onState);
      reject(new Error('Timeout waiting for BLE adapter (poweredOn)'));
    }, 15000);
    const onState = (state: string): void => {
      if (state === 'poweredOn') {
        clearTimeout(to);
        noble.removeListener('stateChange', onState);
        resolve();
      } else if (state === 'unsupported' || state === 'unauthorized') {
        clearTimeout(to);
        noble.removeListener('stateChange', onState);
        reject(new Error(`Bluetooth adapter: ${state}`));
      }
    };
    noble.on('stateChange', onState);
  });
}

async function readBatteryOnce(peripheral: Peripheral, displayName: string): Promise<{ pct: number } | { err: string }> {
  const uuids = getCharacteristicUUIDs(displayName);
  const svc = UUID_HEX(uuids.service);
  const bat = UUID_HEX(uuids.battery);
  await peripheral.connectAsync();
  try {
    const { characteristics } = await peripheral.discoverSomeServicesAndCharacteristicsAsync([svc], [bat]);
    const c = characteristics.find((ch) => UUID_HEX(ch.uuid) === bat);
    if (!c) return { err: 'battery char missing' };
    const buf = await c.readAsync();
    const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    const pct = parseBatteryData(dv);
    return { pct };
  } finally {
    try {
      await peripheral.disconnectAsync();
    } catch {
      /* ignore */
    }
  }
}

export function parseBleRssiMonitorArgv(argv: string[]): BleRssiMonitorCliArgs {
  const namePrefixes: string[] = [];
  let batteryIntervalSec = 30;
  let refreshMs = 250;

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--rssi-name-prefix' && argv[i + 1]) {
      namePrefixes.push(argv[++i]);
    } else if (a === '--rssi-battery-interval' && argv[i + 1]) {
      batteryIntervalSec = Math.max(0, parseInt(argv[++i], 10) || 0);
    } else if (a === '--rssi-refresh-ms' && argv[i + 1]) {
      refreshMs = Math.max(100, parseInt(argv[++i], 10) || 250);
    }
  }
  if (namePrefixes.length === 0) namePrefixes.push('Headband');

  return {
    options: { namePrefixes, batteryIntervalSec, refreshMs },
  };
}

export async function runBleRssiMonitor(options: BleRssiMonitorOptions): Promise<void> {
  const rows = new Map<string, RowState>();

  const onDiscover = (peripheral: Peripheral): void => {
    const name = peripheral.advertisement?.localName;
    const mfg = peripheral.advertisement?.manufacturerData;
    const advSerial = decodeNeirySerialFromManufacturer(mfg);
    const matchName = matchesNamePrefixes(name, options.namePrefixes);
    const matchMfg = advSerial !== null && !matchName;
    if (!matchName && !matchMfg) return;

    const displayName = name && name.trim() !== '' ? name : 'Headband Pro';
    const now = Date.now();
    const prev = rows.get(peripheral.id);
    if (prev) {
      prev.peripheral = peripheral;
      prev.displayName = displayName;
      prev.rssi = peripheral.rssi;
      prev.lastAdvMs = now;
      if (advSerial !== null) prev.advSerial = advSerial;
    } else {
      rows.set(peripheral.id, {
        peripheral,
        id: peripheral.id,
        displayName,
        rssi: peripheral.rssi,
        lastAdvMs: now,
        advSerial: advSerial,
        batteryPct: null,
        batteryErr: null,
        batteryUpdatedMs: null,
      });
    }
  };

  await waitPoweredOn();

  noble.on('discover', onDiscover);
  await noble.startScanningAsync([], true);

  const uiTimer = setInterval(() => {
    const now = Date.now();
    process.stdout.write(`\x1B[2J\x1B[H${renderTable(Array.from(rows.values()), now, options.batteryIntervalSec)}\n`);
  }, options.refreshMs);

  const batteryTimer =
    options.batteryIntervalSec > 0
      ? setInterval(() => {
          void (async () => {
            if (batteryPollInFlight) return;
            const list = Array.from(rows.values()).filter((r) => Date.now() - r.lastAdvMs < 8000);
            if (list.length === 0) return;
            batteryPollInFlight = true;
            try {
              await noble.stopScanningAsync();
              for (const r of list) {
                try {
                  const res = await readBatteryOnce(r.peripheral, r.displayName);
                  if ('pct' in res) {
                    r.batteryPct = res.pct;
                    r.batteryErr = null;
                    r.batteryUpdatedMs = Date.now();
                  } else {
                    r.batteryErr = res.err;
                  }
                } catch (e) {
                  r.batteryErr = e instanceof Error ? e.message : String(e);
                }
                await sleep(400);
              }
            } finally {
              try {
                await noble.startScanningAsync([], true);
              } catch {
                /* ignore */
              }
              batteryPollInFlight = false;
            }
          })();
        }, Math.max(options.batteryIntervalSec, 5) * 1000)
      : null;

  await new Promise<void>((resolve) => {
    const shutdown = (): void => {
      clearInterval(uiTimer);
      if (batteryTimer) clearInterval(batteryTimer);
      noble.removeListener('discover', onDiscover);
      void noble.stopScanningAsync().finally(() => resolve());
    };
    process.once('SIGINT', shutdown);
    process.once('SIGTERM', shutdown);
  });
}

async function main(): Promise<void> {
  const { options } = parseBleRssiMonitorArgv(process.argv.slice(2));
  console.error(
    'Note: stop other Neiry CLI sessions using BLE on this PC (--auto, bridge) to avoid stack contention.',
  );
  await runBleRssiMonitor(options);
}

const selfFile = fileURLToPath(import.meta.url);
const invokedAsCliScript = process.argv.some((arg) => {
  if (!arg.endsWith('.ts') && !arg.endsWith('.js')) return false;
  try {
    return path.resolve(arg) === path.resolve(selfFile);
  } catch {
    return false;
  }
});
if (invokedAsCliScript) {
  void main().catch((e) => {
    console.error(e instanceof Error ? e.message : String(e));
    process.exit(1);
  });
}
