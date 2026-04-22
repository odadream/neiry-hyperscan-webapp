#!/usr/bin/env node
/**
 * LED Hunt — Test command sequences and watch for PPG red LED
 * 
 * This tool sends different command sequences and watches ALL notify
 * characteristics for data. YOU must watch the device for red LED.
 * 
 * Usage:
 *   npx tsx src/tools/led-hunt.ts --seq <number>
 * 
 * Sequences:
 *   1: Standard PPG (0x01, 0x02, settings, 0x03, 0x07)
 *   2: PPG before signal (0x01, 0x02, settings, 0x07, 0x03)
 *   3: PPG only (0x01, 0x02, settings, 0x07)
 *   4: PPG right after powerdown (0x01, 0x07, 0x02, settings, 0x03)
 *   5: Double PPG (0x01, 0x02, settings, 0x07, 0x07)
 *   6: MEMS standard (0x01, 0x02, settings, 0x03, 0x05)
 *   7: MEMS before signal (0x01, 0x02, settings, 0x05, 0x03)
 *   8: Both (0x01, 0x02, settings, 0x03, 0x05, 0x07)
 *   9: Both reversed (0x01, 0x02, settings, 0x03, 0x07, 0x05)
 *   10: Settings with 0x07 embedded
 */

import { Bluetooth } from 'webbluetooth';
import { mkdirSync, existsSync, createWriteStream } from 'fs';
import { join, dirname } from 'path';

const SERVICE = '7e400001-b534-f393-68a9-e50e24dcca95';
const SETTINGS = new Uint8Array([0x08, 0x01, 0x03, 0x01, 0x03, 0x01, 0x03, 0x01, 0x03, 0x01, 0x01, 0x01, 0x01, 0x01]);

function sleep(ms: number): Promise<void> {
  return new Promise(r => setTimeout(r, ms));
}

function buf2hex(buf: DataView): string {
  return Array.from(new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength))
    .map(b => b.toString(16).padStart(2, '0')).join(' ');
}

function nowUs(): number {
  return performance.now() * 1000;
}

interface Sequence {
  name: string;
  steps: { cmd: Uint8Array; delay: number; label: string }[];
}

const SEQUENCES: Sequence[] = [
  {
    name: 'Standard PPG (signal then 0x07)',
    steps: [
      { cmd: new Uint8Array([0x01]), delay: 1200, label: 'POWER_DOWN' },
      { cmd: new Uint8Array([0x02]), delay: 50, label: 'GO_IDLE' },
      { cmd: SETTINGS, delay: 50, label: 'SETTINGS' },
      { cmd: new Uint8Array([0x03]), delay: 50, label: 'START_SIGNAL' },
      { cmd: new Uint8Array([0x07]), delay: 0, label: 'START_PPG' },
    ]
  },
  {
    name: 'PPG before signal',
    steps: [
      { cmd: new Uint8Array([0x01]), delay: 1200, label: 'POWER_DOWN' },
      { cmd: new Uint8Array([0x02]), delay: 50, label: 'GO_IDLE' },
      { cmd: SETTINGS, delay: 50, label: 'SETTINGS' },
      { cmd: new Uint8Array([0x07]), delay: 500, label: 'START_PPG' },
      { cmd: new Uint8Array([0x03]), delay: 0, label: 'START_SIGNAL' },
    ]
  },
  {
    name: 'PPG only (no signal)',
    steps: [
      { cmd: new Uint8Array([0x01]), delay: 1200, label: 'POWER_DOWN' },
      { cmd: new Uint8Array([0x02]), delay: 50, label: 'GO_IDLE' },
      { cmd: SETTINGS, delay: 50, label: 'SETTINGS' },
      { cmd: new Uint8Array([0x07]), delay: 0, label: 'START_PPG' },
    ]
  },
  {
    name: 'PPG right after powerdown',
    steps: [
      { cmd: new Uint8Array([0x01]), delay: 1200, label: 'POWER_DOWN' },
      { cmd: new Uint8Array([0x07]), delay: 500, label: 'START_PPG' },
      { cmd: new Uint8Array([0x02]), delay: 50, label: 'GO_IDLE' },
      { cmd: SETTINGS, delay: 50, label: 'SETTINGS' },
      { cmd: new Uint8Array([0x03]), delay: 0, label: 'START_SIGNAL' },
    ]
  },
  {
    name: 'Double PPG command',
    steps: [
      { cmd: new Uint8Array([0x01]), delay: 1200, label: 'POWER_DOWN' },
      { cmd: new Uint8Array([0x02]), delay: 50, label: 'GO_IDLE' },
      { cmd: SETTINGS, delay: 50, label: 'SETTINGS' },
      { cmd: new Uint8Array([0x03]), delay: 50, label: 'START_SIGNAL' },
      { cmd: new Uint8Array([0x07]), delay: 200, label: 'START_PPG #1' },
      { cmd: new Uint8Array([0x07]), delay: 0, label: 'START_PPG #2' },
    ]
  },
  {
    name: 'Standard MEMS',
    steps: [
      { cmd: new Uint8Array([0x01]), delay: 1200, label: 'POWER_DOWN' },
      { cmd: new Uint8Array([0x02]), delay: 50, label: 'GO_IDLE' },
      { cmd: SETTINGS, delay: 50, label: 'SETTINGS' },
      { cmd: new Uint8Array([0x03]), delay: 50, label: 'START_SIGNAL' },
      { cmd: new Uint8Array([0x05]), delay: 0, label: 'START_MEMS' },
    ]
  },
  {
    name: 'MEMS before signal',
    steps: [
      { cmd: new Uint8Array([0x01]), delay: 1200, label: 'POWER_DOWN' },
      { cmd: new Uint8Array([0x02]), delay: 50, label: 'GO_IDLE' },
      { cmd: SETTINGS, delay: 50, label: 'SETTINGS' },
      { cmd: new Uint8Array([0x05]), delay: 500, label: 'START_MEMS' },
      { cmd: new Uint8Array([0x03]), delay: 0, label: 'START_SIGNAL' },
    ]
  },
  {
    name: 'Both (MEMS then PPG)',
    steps: [
      { cmd: new Uint8Array([0x01]), delay: 1200, label: 'POWER_DOWN' },
      { cmd: new Uint8Array([0x02]), delay: 50, label: 'GO_IDLE' },
      { cmd: SETTINGS, delay: 50, label: 'SETTINGS' },
      { cmd: new Uint8Array([0x03]), delay: 50, label: 'START_SIGNAL' },
      { cmd: new Uint8Array([0x05]), delay: 50, label: 'START_MEMS' },
      { cmd: new Uint8Array([0x07]), delay: 0, label: 'START_PPG' },
    ]
  },
  {
    name: 'Both reversed (PPG then MEMS)',
    steps: [
      { cmd: new Uint8Array([0x01]), delay: 1200, label: 'POWER_DOWN' },
      { cmd: new Uint8Array([0x02]), delay: 50, label: 'GO_IDLE' },
      { cmd: SETTINGS, delay: 50, label: 'SETTINGS' },
      { cmd: new Uint8Array([0x03]), delay: 50, label: 'START_SIGNAL' },
      { cmd: new Uint8Array([0x07]), delay: 50, label: 'START_PPG' },
      { cmd: new Uint8Array([0x05]), delay: 0, label: 'START_MEMS' },
    ]
  },
  {
    name: 'Settings with 0x07 embedded',
    steps: [
      { cmd: new Uint8Array([0x01]), delay: 1200, label: 'POWER_DOWN' },
      { cmd: new Uint8Array([0x02]), delay: 50, label: 'GO_IDLE' },
      { cmd: new Uint8Array([0x08, 0x01, 0x03, 0x01, 0x03, 0x01, 0x03, 0x01, 0x03, 0x01, 0x01, 0x01, 0x01, 0x07]), delay: 50, label: 'SETTINGS_MOD' },
      { cmd: new Uint8Array([0x03]), delay: 0, label: 'START_SIGNAL' },
    ]
  },
];

async function main() {
  const seqArg = process.argv.includes('--seq') 
    ? parseInt(process.argv[process.argv.indexOf('--seq') + 1]) 
    : 0;
  
  const durationSec = process.argv.includes('--duration')
    ? parseInt(process.argv[process.argv.indexOf('--duration') + 1])
    : 10;

  if (seqArg === 0) {
    console.log('🔬 LED Hunt — Test command sequences and watch for PPG red LED\n');
    console.log('Usage: npx tsx src/tools/led-hunt.ts --seq <number> [--duration <sec>]\n');
    console.log('Available sequences:');
    SEQUENCES.forEach((s, i) => {
      console.log(`  ${i + 1}: ${s.name}`);
    });
    console.log('\n👁️  WATCH THE DEVICE FOR RED LED!\n');
    return;
  }

  const seqIdx = seqArg - 1;
  if (seqIdx < 0 || seqIdx >= SEQUENCES.length) {
    console.error(`Invalid sequence number: ${seqArg}`);
    process.exit(1);
  }

  const sequence = SEQUENCES[seqIdx];
  console.log(`🔬 LED Hunt — Sequence ${seqArg}: ${sequence.name}`);
  console.log(`⏱️  Duration: ${durationSec}s`);
  console.log('👁️  WATCH THE DEVICE FOR RED LED!\n');

  // Setup output file
  const dataDir = join(process.cwd(), 'data');
  if (!existsSync(dataDir)) mkdirSync(dataDir, { recursive: true });
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const outFile = join(dataDir, `led-hunt-seq${seqArg}-${timestamp}.hexl`);
  const stream = createWriteStream(outFile);
  stream.write(`# LED Hunt — Sequence ${seqArg}: ${sequence.name}\n`);
  stream.write(`# Duration: ${durationSec}s\n`);
  stream.write(`# ---\n`);

  const bt = new Bluetooth({ scanTime: 15 });
  const device = await bt.requestDevice({
    filters: [{ namePrefix: 'Headband' }],
    optionalServices: [SERVICE],
  });

  console.log(`📟 Device: ${device.name}\n`);
  const gatt = await device.gatt.connect();
  const service = await gatt.getPrimaryService(SERVICE);
  
  const chars = await service.getCharacteristics();
  const writeChar = chars.find(c => c.properties.write);
  const notifyChars = chars.filter(c => c.properties.notify);

  // Subscribe to all notify characteristics
  const counts = new Map<string, { count: number; firstHex: string; lengths: Map<number, number> }>();
  
  for (const ch of notifyChars) {
    // Extract last 4 hex digits before the standard suffix
    const parts = ch.uuid.split('-');
    const lastPart = parts[parts.length - 1];
    const suffix = lastPart.substring(0, 4); // e.g. '0002' from '0002cca9...'
    counts.set(suffix, { count: 0, firstHex: '', lengths: new Map() });
    
    await ch.startNotifications();
    ch.addEventListener('characteristicvaluechanged', (event: Event) => {
      const target = event.target as any;
      const value = target.value as DataView;
      if (!value) return;
      
      const ts = nowUs();
      const hex = buf2hex(value);
      const line = `${Math.round(ts)} ${device.id} ${suffix} ${hex}\n`;
      stream.write(line);
      
      const stats = counts.get(suffix)!;
      stats.count++;
      stats.lengths.set(value.byteLength, (stats.lengths.get(value.byteLength) || 0) + 1);
      if (!stats.firstHex) stats.firstHex = hex;
    });
  }

  // Send sequence
  if (writeChar) {
    console.log('📤 Sequence:');
    for (const step of sequence.steps) {
      const hex = Array.from(step.cmd).map(b => '0x' + b.toString(16).padStart(2, '0')).join(' ');
      console.log(`   → ${hex} (${step.label})`);
      await writeChar.writeValueWithResponse(step.cmd.buffer as ArrayBuffer);
      if (step.delay > 0) await sleep(step.delay);
    }
  }

  console.log(`\n⏱️  Collecting for ${durationSec} seconds...`);
  console.log('👁️  DID THE RED LED TURN ON? (y/n)\n');
  await sleep(durationSec * 1000);

  // Stop
  console.log('\n🛑 Stopping...');
  if (writeChar) {
    await writeChar.writeValueWithResponse(new Uint8Array([0x02]).buffer as ArrayBuffer);
  }
  await gatt.disconnect();
  stream.end();

  // Report
  console.log(`\n📊 Results for "${sequence.name}"`);
  console.log('=' .repeat(50));
  for (const [suffix, stats] of counts) {
    console.log(`\n0x${suffix}: ${stats.count} packets`);
    console.log(`  First packet: ${stats.firstHex.substring(0, 60)}...`);
    console.log('  Lengths:');
    for (const [len, cnt] of [...stats.lengths.entries()].sort((a, b) => b[1] - a[1])) {
      console.log(`    ${len} bytes: ${cnt}`);
    }
  }
  console.log(`\n💾 Saved to: ${outFile}\n`);
}

main().catch(e => {
  console.error(e);
  process.exit(1);
});
