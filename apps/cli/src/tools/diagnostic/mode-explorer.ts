#!/usr/bin/env node
/**
 * Mode Explorer — test different BLE command sequences for MEMS/PPG/Resistance
 * Usage: npx tsx src/tools/mode-explorer.ts --mode <mode> --duration <seconds>
 *
 * Modes:
 *   signal        - EEG only (0x01, 0x02, settings, 0x03)
 *   resist        - Resistance only (0x01, 0x02, settings, 0x04)
 *   mems          - EEG + MEMS (0x01, 0x02, settings, 0x03, 0x05)
 *   ppg           - EEG + PPG (0x01, 0x02, settings, 0x03, 0x07)
 *   mems-only     - MEMS only (0x01, 0x02, settings, 0x05)
 *   ppg-only      - PPG only (0x01, 0x02, settings, 0x07)
 *   signal+mems   - Same as mems
 *   signal+ppg    - Same as ppg
 *   all           - EEG + MEMS + PPG (0x01, 0x02, settings, 0x03, 0x05, 0x07)
 */

import { Bluetooth } from 'webbluetooth';
import { mkdirSync, existsSync, createWriteStream, WriteStream } from 'fs';
import { dirname, join } from 'path';
import {
  GATT_SERVICE_HEADBAND,
  SETTINGS_PACKET,
  TIMING,
} from 'neiry-ble-core';

const COMMANDS = {
  POWER_DOWN: 0x01,
  GO_IDLE: 0x02,
  START_SIGNAL: 0x03,
  START_RESIST: 0x04,
  START_MEMS: 0x05,
  STOP_MEMS: 0x06,
  START_PPG: 0x07,
  STOP_PPG: 0x08,
} as const;

interface ExploreOptions {
  mode: string;
  durationSec: number;
  outputFile: string;
  maxDevices: number;
  verbose: boolean;
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

function buf2hex(buf: DataView | ArrayBuffer | Uint8Array | null): string {
  if (!buf) return '';
  let bytes: Uint8Array;
  if (buf instanceof DataView) bytes = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  else if (buf instanceof ArrayBuffer) bytes = new Uint8Array(buf);
  else bytes = buf;
  return Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join(' ');
}

function nowUs(): number {
  return performance.now() * 1000;
}

function parseArgs(): ExploreOptions {
  const args = process.argv.slice(2);
  const opts: ExploreOptions = {
    mode: 'signal',
    durationSec: 10,
    outputFile: '',
    maxDevices: 2,
    verbose: false,
  };

  for (let i = 0; i < args.length; i++) {
    switch (args[i]) {
      case '--mode': opts.mode = args[++i]; break;
      case '--duration': opts.durationSec = parseInt(args[++i], 10); break;
      case '--output': opts.outputFile = args[++i]; break;
      case '--max-devices': opts.maxDevices = parseInt(args[++i], 10); break;
      case '--verbose':
      case '-v': opts.verbose = true; break;
      case '--help':
      case '-h': printHelp(); process.exit(0);
    }
  }

  if (!opts.outputFile) {
    const ts = new Date().toISOString().replace(/[:.]/g, '-');
    opts.outputFile = join('data', `explore-${opts.mode}-${ts}.hexl`);
  }

  return opts;
}

function printHelp(): void {
  console.log(`
mode-explorer — Test different BLE command sequences for MEMS/PPG/Resistance

Usage:
  npx tsx src/tools/mode-explorer.ts [options]

Options:
  --mode <mode>       Mode: signal|resist|mems|ppg|mems-only|ppg-only|all (default: signal)
  --duration <sec>    Collection duration (default: 10)
  --output <file>     Output file (default: data/explore-<mode>-<timestamp>.hexl)
  --max-devices <n>   Max devices to connect (default: 2)
  --verbose, -v       Show packets in console
  --help, -h          Show this help

Examples:
  npx tsx src/tools/mode-explorer.ts --mode mems --duration 15
  npx tsx src/tools/mode-explorer.ts --mode ppg --duration 15 --verbose
  npx tsx src/tools/mode-explorer.ts --mode all --duration 20 --max-devices 1
`);
}

function getModeSequence(mode: string): Array<{ cmd: Uint8Array; delay: number; label: string }> {
  const settings = Array.from(SETTINGS_PACKET);
  const seq: Array<{ cmd: Uint8Array; delay: number; label: string }> = [];

  const add = (cmd: number[], delay: number, label: string) => {
    seq.push({ cmd: new Uint8Array(cmd), delay, label });
  };

  // Always start with power-down → idle
  add([COMMANDS.POWER_DOWN], TIMING.POWERDOWN_TO_IDLE, 'POWER_DOWN');
  add([COMMANDS.GO_IDLE], TIMING.IDLE_TO_SETTINGS, 'GO_IDLE');
  add(settings, TIMING.SETTINGS_TO_START, 'SETTINGS');

  switch (mode) {
    case 'signal':
      add([COMMANDS.START_SIGNAL], 0, 'START_SIGNAL');
      break;
    case 'resist':
      add([COMMANDS.START_RESIST], 0, 'START_RESIST');
      break;
    case 'mems':
    case 'signal+mems':
      add([COMMANDS.START_SIGNAL], 50, 'START_SIGNAL');
      add([COMMANDS.START_MEMS], 0, 'START_MEMS');
      break;
    case 'ppg':
    case 'signal+ppg':
      add([COMMANDS.START_SIGNAL], 50, 'START_SIGNAL');
      add([COMMANDS.START_PPG], 0, 'START_PPG');
      break;
    case 'mems-only':
      add([COMMANDS.START_MEMS], 0, 'START_MEMS');
      break;
    case 'ppg-only':
      add([COMMANDS.START_PPG], 0, 'START_PPG');
      break;
    case 'all':
      add([COMMANDS.START_SIGNAL], 50, 'START_SIGNAL');
      add([COMMANDS.START_MEMS], 50, 'START_MEMS');
      add([COMMANDS.START_PPG], 0, 'START_PPG');
      break;
    default:
      throw new Error(`Unknown mode: ${mode}`);
  }

  return seq;
}

async function main() {
  const opts = parseArgs();
  const seq = getModeSequence(opts.mode);

  // Setup output
  const outDir = dirname(opts.outputFile);
  if (!existsSync(outDir)) mkdirSync(outDir, { recursive: true });
  const stream: WriteStream = createWriteStream(opts.outputFile, { flags: 'a' });

  stream.write(`# mode-explorer session\n`);
  stream.write(`# mode: ${opts.mode}\n`);
  stream.write(`# duration: ${opts.durationSec}s\n`);
  stream.write(`# sequence:\n`);
  for (const step of seq) {
    const hex = Array.from(step.cmd).map(b => '0x' + b.toString(16).padStart(2, '0')).join(' ');
    stream.write(`#   ${step.label}: ${hex} (delay ${step.delay}ms)\n`);
  }
  stream.write(`# format: <timestamp_us> <device_id> <hex_bytes>\n`);
  stream.write(`---\n`);

  console.log(`\n🔬 Mode Explorer: mode=${opts.mode}, duration=${opts.durationSec}s`);
  console.log(`   Sequence:`);
  for (const step of seq) {
    const hex = Array.from(step.cmd).map(b => '0x' + b.toString(16).padStart(2, '0')).join(' ');
    console.log(`     ${step.label}: ${hex}`);
  }
  console.log(`   Output: ${opts.outputFile}\n`);

  // Scan
  const services = [
    '7e400001-b534-f393-68a9-e50e24dcca95',
    '00001800-0000-1000-8000-00805f9b34fb',
    '00001801-0000-1000-8000-00805f9b34fb',
    '0000180f-0000-1000-8000-00805f9b34fb',
  ];
  const filters = [{ namePrefix: 'Headband' }, { namePrefix: 'Headphone' }, { namePrefix: 'BrainBit' }];

  console.log('🔍 Scanning for devices...\n');
  const bt = new Bluetooth({ scanTime: 15, deviceFound: (d: any) => {
    const name = d.name || '';
    return ['Headband', 'Headphone', 'BrainBit'].some((p) => name.startsWith(p));
  }});

  const devices = new Map<string, { name: string; gatt: any; notifyChar: any; writeChar: any }>();
  const seenIds = new Set<string>();

  while (devices.size < opts.maxDevices) {
    try {
      const btDevice = await Promise.race([
        bt.requestDevice({ filters, optionalServices: services }),
        new Promise<null>((_, reject) => setTimeout(() => reject(new Error('SCAN_TIMEOUT')), 17000)),
      ]);
      if (!btDevice) break;
      if (seenIds.has(btDevice.id)) continue;
      seenIds.add(btDevice.id);

      const name = btDevice.name || 'Unknown';
      console.log(`  ✅ ${name} (${btDevice.id})`);

      const gatt = btDevice.gatt;
      if (!gatt) continue;

      await gatt.connect();
      if (!gatt.connected) continue;

      console.log(`     🔗 Connected`);

      const svc = await gatt.getPrimaryService(GATT_SERVICE_HEADBAND);
      const notifyChar = await svc.getCharacteristic('7e400004-b534-f393-68a9-e50e24dcca95');
      const writeChar = await svc.getCharacteristic('7e400003-b534-f393-68a9-e50e24dcca95');

      devices.set(btDevice.id, { name, gatt, notifyChar, writeChar });
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e);
      if (m.includes('timeout') || m.includes('cancelled')) {
        console.log('  ⏱️  Scan timed out');
        break;
      }
      console.log(`  ❌ Error: ${m}`);
      break;
    }
  }

  if (devices.size === 0) {
    console.log('\n❌ No devices found\n');
    stream.end();
    process.exit(1);
  }

  console.log(`\n📡 Sending ${opts.mode} sequence to ${devices.size} device(s)...\n`);

  // Setup notifications BEFORE sending commands
  const packetCounts = new Map<string, number>();
  const packetLengths = new Map<string, Map<number, number>>();
  let totalPackets = 0;
  let startTime = 0;

  for (const [deviceId, dev] of devices) {
    packetCounts.set(deviceId, 0);
    packetLengths.set(deviceId, new Map());

    await dev.notifyChar.startNotifications();

    const handler = (event: Event) => {
      const ch = event.target as any;
      const value = ch.value as DataView;
      if (!value) return;

      const ts = nowUs();
      const hex = buf2hex(value);
      const line = `${Math.round(ts)} ${deviceId} ${hex}\n`;
      stream.write(line);

      const count = packetCounts.get(deviceId)! + 1;
      packetCounts.set(deviceId, count);
      totalPackets++;

      const lengths = packetLengths.get(deviceId)!;
      const len = value.byteLength;
      lengths.set(len, (lengths.get(len) || 0) + 1);

      if (opts.verbose && count <= 20) {
        console.log(`[${dev.name}] ${hex.substring(0, 60)}...`);
      }

      if (totalPackets % 500 === 0) {
        const elapsed = (ts - startTime) / 1_000_000;
        process.stdout.write(`\r  📊 ${totalPackets} packets total, ${elapsed.toFixed(1)}s elapsed`);
      }
    };

    dev.notifyChar.addEventListener('characteristicvaluechanged', handler);
  }

  // Send sequence
  for (const [deviceId, dev] of devices) {
    for (const step of seq) {
      const hex = Array.from(step.cmd).map(b => '0x' + b.toString(16).padStart(2, '0')).join(' ');
      console.log(`  [${deviceId}] → ${hex} (${step.label})`);
      await dev.writeChar.writeValueWithResponse(step.cmd.buffer as ArrayBuffer);
      if (step.delay > 0) await sleep(step.delay);
    }
    console.log(`  ▶️  ${dev.name} sequence sent`);
  }

  // Collect
  console.log(`\n⏱️  Collecting for ${opts.durationSec} seconds...`);
  startTime = nowUs();
  await sleep(opts.durationSec * 1000);

  // Stop
  console.log('\n🛑 Stopping...');
  for (const [deviceId, dev] of devices) {
    try {
      await dev.writeChar.writeValueWithResponse(new Uint8Array([COMMANDS.GO_IDLE]).buffer as ArrayBuffer);
      await sleep(100);
      await dev.gatt.disconnect();
    } catch (e) {
      // ignore
    }
  }

  stream.end();

  // Report
  console.log(`\n📊 Report`);
  console.log(`========`);
  for (const [deviceId, dev] of devices) {
    const count = packetCounts.get(deviceId)!;
    const lengths = packetLengths.get(deviceId)!;
    console.log(`\n${deviceId}: ${count} packets`);
    console.log('  Lengths:');
    for (const [len, cnt] of [...lengths.entries()].sort((a, b) => b[1] - a[1])) {
      console.log(`    ${len} bytes: ${cnt} packets`);
    }
  }
  console.log(`\n💾 Saved to: ${opts.outputFile}\n`);
}

main().catch(e => {
  console.error(e);
  process.exit(1);
});
