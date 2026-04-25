#!/usr/bin/env node
// raw-dump.ts — Capture ALL notify packets as raw hex (no parsing)
// Unix Way: do one thing well — just dump raw bytes
//
// Usage:
//   npx tsx src/tools/raw-dump.ts [options]
//
// Options:
//   --duration <sec>    Collection duration (default: 60)
//   --output <file>     Output file (default: data/raw-<timestamp>.hexl)
//   --mode <mode>       Startup mode: signal|resist|signal+resist (default: signal)
//   --max-devices <n>   Max devices to connect (default: 2)
//   --verbose           Show each packet in console
//
// Output format (one line per packet):
//   <timestamp_us> <device_id> <hex_bytes_space_separated>
//   Example:
//   1234567890123 fc:e3:27:df:34:61 00 00 00 00 00 01 02 03 ...

import { Bluetooth } from 'webbluetooth';
import { mkdirSync, existsSync, createWriteStream, WriteStream } from 'fs';
import { dirname, join } from 'path';
import { Logger } from '../../core/logger.js';
import { mergeConfig } from '../../core/config.js';

// ─── Helpers ───────────────────────────────────────────────────────────────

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
  return performance.now() * 1000; // microseconds
}

interface DumpOptions {
  durationSec: number;
  outputFile: string;
  mode: 'signal' | 'resist' | 'signal+resist';
  maxDevices: number;
  verbose: boolean;
}

function parseArgs(): DumpOptions {
  const args = process.argv.slice(2);
  const opts: DumpOptions = {
    durationSec: 60,
    outputFile: '',
    mode: 'signal',
    maxDevices: 2,
    verbose: false,
  };

  for (let i = 0; i < args.length; i++) {
    switch (args[i]) {
      case '--duration':
        opts.durationSec = parseInt(args[++i], 10);
        break;
      case '--output':
        opts.outputFile = args[++i];
        break;
      case '--mode':
        opts.mode = args[++i] as DumpOptions['mode'];
        break;
      case '--max-devices':
        opts.maxDevices = parseInt(args[++i], 10);
        break;
      case '--verbose':
      case '-v':
        opts.verbose = true;
        break;
      case '--help':
      case '-h':
        printHelp();
        process.exit(0);
    }
  }

  if (!opts.outputFile) {
    const ts = new Date().toISOString().replace(/[:.]/g, '-');
    opts.outputFile = join('data', `raw-${ts}.hexl`);
  }

  return opts;
}

function printHelp(): void {
  console.log(`
raw-dump — Capture ALL BLE notify packets as raw hex

Usage:
  npx tsx src/tools/raw-dump.ts [options]

Options:
  --duration <sec>    Collection duration (default: 60)
  --output <file>     Output file (default: data/raw-<timestamp>.hexl)
  --mode <mode>       Startup mode: signal|resist|signal+resist (default: signal)
  --max-devices <n>   Max devices to connect (default: 2)
  --verbose, -v       Show each packet in console
  --help, -h          Show this help

Output format (one line per packet):
  <timestamp_us> <device_id> <hex_bytes>

Examples:
  npx tsx src/tools/raw-dump.ts --duration 60 --mode signal
  npx tsx src/tools/raw-dump.ts --duration 30 --mode resist --output data/resist.hexl
  npx tsx src/tools/raw-dump.ts --duration 120 --max-devices 1 --verbose
`);
}

// ─── Main ──────────────────────────────────────────────────────────────────

async function main() {
  const opts = parseArgs();

  // Setup output directory
  const outDir = dirname(opts.outputFile);
  if (!existsSync(outDir)) mkdirSync(outDir, { recursive: true });

  // Open output file
  const stream: WriteStream = createWriteStream(opts.outputFile, { flags: 'a' });
  stream.write(`# raw-dump session\n`);
  stream.write(`# mode: ${opts.mode}\n`);
  stream.write(`# duration: ${opts.durationSec}s\n`);
  stream.write(`# format: <timestamp_us> <device_id> <hex_bytes>\n`);
  stream.write(`# started_at: ${new Date().toISOString()}\n`);
  stream.write(`---\n`);

  // Logger (minimal, to logs/)
  const logger = new Logger({
    logDir: './logs',
    consoleLevel: opts.verbose ? 'debug' : 'info',
    fileLevel: 'debug',
    enableJson: false,
    enableMarkdown: false,
  });

  logger.info('init', `raw-dump starting: mode=${opts.mode}, duration=${opts.durationSec}s, output=${opts.outputFile}`);

  // Device registry
  const devices = new Map<string, { name: string; gatt: any; notifyChar: any; writeChar: any }>();
  let packetCount = 0;
  let startTime = 0;

  // Scan for devices
  const services = [
    '7e400001-b534-f393-68a9-e50e24dcca95',
    '00001800-0000-1000-8000-00805f9b34fb',
    '00001801-0000-1000-8000-00805f9b34fb',
    '0000180f-0000-1000-8000-00805f9b34fb',
  ];
  const filters = [{ namePrefix: 'Headband' }, { namePrefix: 'Headphone' }, { namePrefix: 'BrainBit' }];

  logger.info('discovery', `Scanning for up to ${opts.maxDevices} devices...`);
  console.log(`\n🔍 Scanning for devices (press Ctrl+C to abort)...\n`);

  const bt = new Bluetooth({ scanTime: 15, deviceFound: (d) => {
    const name = d.name || '';
    return ['Headband', 'Headphone', 'BrainBit'].some((p) => name.startsWith(p));
  }});

  // Collect devices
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
      logger.info('discovery', `Found: ${name} (${btDevice.id})`);
      console.log(`  ✅ ${name} (${btDevice.id})`);

      // Connect
      const gatt = btDevice.gatt;
      if (!gatt) {
        logger.warn('connection', `No GATT for ${name}`);
        continue;
      }

      await gatt.connect();
      if (!gatt.connected) {
        logger.warn('connection', `GATT dropped for ${name}`);
        continue;
      }

      logger.success('connection', `${name} connected`);
      console.log(`     🔗 Connected`);

      // Get service and characteristics
      const svc = await gatt.getPrimaryService('7e400001-b534-f393-68a9-e50e24dcca95');
      const notifyChar = await svc.getCharacteristic('7e400004-b534-f393-68a9-e50e24dcca95');
      const writeChar = await svc.getCharacteristic('7e400003-b534-f393-68a9-e50e24dcca95');

      devices.set(btDevice.id, { name, gatt, notifyChar, writeChar });

    } catch (e) {
      const m = e instanceof Error ? e.message : String(e);
      if (m.includes('timeout') || m.includes('cancelled')) {
        logger.info('discovery', 'Scan ended');
        break;
      }
      logger.error('discovery', `Scan error: ${m}`);
      break;
    }
  }

  if (devices.size === 0) {
    logger.error('discovery', 'No devices found');
    console.log('\n❌ No devices found. Make sure devices are powered on and in range.\n');
    stream.end();
    process.exit(1);
  }

  logger.info('discovery', `Connected ${devices.size} device(s)`);
  console.log(`\n📡 Starting ${opts.mode} mode on ${devices.size} device(s)...\n`);

  // Setup notify handlers for ALL devices
  for (const [deviceId, dev] of devices) {
    await dev.notifyChar.startNotifications();

    const handler = (event: Event) => {
      const ch = event.target as any;
      const value = ch.value as DataView;
      if (!value) return;

      const ts = nowUs();
      const hex = buf2hex(value);
      const line = `${Math.round(ts)} ${deviceId} ${hex}\n`;

      stream.write(line);
      packetCount++;

      if (opts.verbose) {
        console.log(`[${dev.name}] ${hex.slice(0, 60)}${hex.length > 60 ? '...' : ''}`);
      }

      // Progress indicator every 1000 packets
      if (packetCount % 1000 === 0) {
        const elapsed = (ts - startTime) / 1_000_000;
        process.stdout.write(`\r  📊 ${packetCount} packets, ${elapsed.toFixed(1)}s elapsed`);
      }
    };

    dev.notifyChar.addEventListener('characteristicvaluechanged', handler);
  }

  // Send startup sequence based on mode
  for (const [deviceId, dev] of devices) {
    const seq = buildStartupSequence(opts.mode);
    for (const step of seq) {
      const hex = Array.from(step.cmd).map((b) => `0x${b.toString(16).padStart(2, '0')}`).join(' ');
      logger.tx('streaming', `→ [${hex}] delay=${step.delay}ms`);
      await dev.writeChar.writeValueWithResponse(step.cmd.buffer as ArrayBuffer);
      if (step.delay > 0) await sleep(step.delay);
    }
    console.log(`  ▶️  ${dev.name} streaming started (${opts.mode})`);
  }

  startTime = nowUs();

  // Collect for specified duration
  logger.info('streaming', `Collecting for ${opts.durationSec} seconds...`);
  console.log(`\n⏱️  Collecting raw packets for ${opts.durationSec} seconds...`);
  console.log(`   Output: ${opts.outputFile}\n`);

  await sleep(opts.durationSec * 1000);

  // Stop
  const elapsedSec = (nowUs() - startTime) / 1_000_000;
  process.stdout.write('\n');

  logger.info('streaming', `Collection complete: ${packetCount} packets in ${elapsedSec.toFixed(1)}s`);
  console.log(`\n✅ Collection complete!`);
  console.log(`   Packets: ${packetCount}`);
  console.log(`   Duration: ${elapsedSec.toFixed(1)}s`);
  console.log(`   Rate: ${(packetCount / elapsedSec).toFixed(1)} pkt/sec`);
  console.log(`   Output: ${opts.outputFile}\n`);

  // Write footer
  stream.write(`---\n`);
  stream.write(`# ended_at: ${new Date().toISOString()}\n`);
  stream.write(`# total_packets: ${packetCount}\n`);
  stream.write(`# duration_sec: ${elapsedSec.toFixed(3)}\n`);
  stream.write(`# rate_pkt_sec: ${(packetCount / elapsedSec).toFixed(3)}\n`);
  stream.end();

  // Graceful disconnect: GO_IDLE → stop notifications → GATT disconnect → cleanup
  for (const [deviceId, dev] of devices) {
    try {
      logger.info('connection', `${dev.name} sending GO_IDLE (0x02)...`);
      await dev.writeChar.writeValue(new Uint8Array([0x02]).buffer as ArrayBuffer);
      await sleep(100);
    } catch (e) {
      logger.warn('connection', `GO_IDLE failed for ${dev.name}: ${e instanceof Error ? e.message : String(e)}`);
    }

    try {
      await dev.notifyChar.stopNotifications();
      dev.gatt.disconnect();
      logger.success('connection', `${dev.name} gracefully disconnected`);
    } catch { /* ignore */ }
  }

  // BLE stack cleanup delay (Windows needs this)
  await sleep(3000);

  logger.finalize();
  process.exit(0);
}

// ─── Startup Sequence Builder ──────────────────────────────────────────────

function buildStartupSequence(mode: DumpOptions['mode']): { cmd: Uint8Array; delay: number }[] {
  const seq: { cmd: Uint8Array; delay: number }[] = [];

  // Powerdown
  seq.push({ cmd: new Uint8Array([0x01]), delay: 1200 });
  // Idle
  seq.push({ cmd: new Uint8Array([0x02]), delay: 50 });
  // Settings packet (same for all modes)
  seq.push({
    cmd: new Uint8Array([0x08, 0x01, 0x03, 0x01, 0x03, 0x01, 0x03, 0x01, 0x03, 0x01, 0x01, 0x01, 0x01, 0x01]),
    delay: 50,
  });

  // Mode-specific command
  switch (mode) {
    case 'signal':
      seq.push({ cmd: new Uint8Array([0x03]), delay: 0 });
      break;
    case 'resist':
      seq.push({ cmd: new Uint8Array([0x04]), delay: 0 });
      break;
    case 'signal+resist':
      // Mode 2: Signal+Resist — отправляем 0x03, но settings packet уже настроен
      seq.push({ cmd: new Uint8Array([0x03]), delay: 0 });
      break;
  }

  return seq;
}

main().catch((err) => {
  console.error('Fatal error:', err);
  process.exit(1);
});
