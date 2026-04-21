#!/usr/bin/env node
/**
 * Notify Hunt — subscribe to ALL notify characteristics and capture data
 * Tests different command sequences to find which characteristics activate
 * Usage: npx tsx src/tools/notify-hunt.ts --duration 20 --mode <mode>
 * Modes: signal, resist, mems, ppg, all
 */

import { Bluetooth } from 'webbluetooth';
import { mkdirSync, existsSync, createWriteStream } from 'fs';
import { join, dirname } from 'path';

function sleep(ms: number): Promise<void> {
  return new Promise(r => setTimeout(r, ms));
}

function buf2hex(buf: DataView | ArrayBuffer | Uint8Array | null): string {
  if (!buf) return '';
  let bytes: Uint8Array;
  if (buf instanceof DataView) bytes = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  else if (buf instanceof ArrayBuffer) bytes = new Uint8Array(buf);
  else bytes = buf;
  return Array.from(bytes).map(b => b.toString(16).padStart(2, '0')).join(' ');
}

function nowUs(): number {
  return performance.now() * 1000;
}

const SETTINGS = new Uint8Array([0x08, 0x01, 0x03, 0x01, 0x03, 0x01, 0x03, 0x01, 0x03, 0x01, 0x01, 0x01, 0x01, 0x01]);

function getSequence(mode: string): Array<{ cmd: Uint8Array; delay: number; label: string }> {
  const seq: Array<{ cmd: Uint8Array; delay: number; label: string }> = [];
  const add = (cmd: number[], delay: number, label: string) => seq.push({ cmd: new Uint8Array(cmd), delay, label });
  
  add([0x01], 1200, 'POWER_DOWN');
  add([0x02], 50, 'GO_IDLE');
  add(Array.from(SETTINGS), 50, 'SETTINGS');
  
  switch (mode) {
    case 'signal': add([0x03], 0, 'START_SIGNAL'); break;
    case 'resist': add([0x04], 0, 'START_RESIST'); break;
    case 'mems': add([0x03], 50, 'START_SIGNAL'); add([0x05], 0, 'START_MEMS'); break;
    case 'ppg': add([0x03], 50, 'START_SIGNAL'); add([0x07], 0, 'START_PPG'); break;
    case 'all': add([0x03], 50, 'START_SIGNAL'); add([0x05], 50, 'START_MEMS'); add([0x07], 0, 'START_PPG'); break;
    default: add([0x03], 0, 'START_SIGNAL');
  }
  return seq;
}

async function main() {
  const args = process.argv.slice(2);
  const durationSec = parseInt(args.find((_, i, arr) => i > 0 && arr[i-1] === '--duration') || '20', 10);
  const mode = args.find((_, i, arr) => i > 0 && arr[i-1] === '--mode') || 'signal';
  
  const outFile = join('data', `notify-hunt-${mode}-${new Date().toISOString().replace(/[:.]/g, '-')}.hexl`);
  if (!existsSync('data')) mkdirSync('data');
  const stream = createWriteStream(outFile);
  
  stream.write(`# notify-hunt session\n`);
  stream.write(`# mode: ${mode}\n`);
  stream.write(`# duration: ${durationSec}s\n`);
  stream.write(`# format: <timestamp_us> <device_id> <char_suffix> <hex_bytes>\n`);
  stream.write(`---\n`);
  
  console.log(`🔍 Notify Hunt — mode=${mode}, duration=${durationSec}s`);
  console.log(`   Output: ${outFile}\n`);
  
  const bt = new Bluetooth({ scanTime: 15 });
  
  console.log('Select a device...');
  const device = await bt.requestDevice({
    filters: [{ namePrefix: 'Headband' }, { namePrefix: 'Headphone' }],
    optionalServices: ['7e400001-b534-f393-68a9-e50e24dcca95'],
  });
  
  console.log(`\n📟 ${device.name} (${device.id})`);
  
  const gatt = await device.gatt.connect();
  const svc = await gatt.getPrimaryService('7e400001-b534-f393-68a9-e50e24dcca95');
  const chars = await svc.getCharacteristics();
  
  const notifyChars = chars.filter(c => c.properties.notify);
  console.log(`\n📡 ${notifyChars.length} notify characteristics:`);
  for (const ch of notifyChars) {
    const suffix = ch.uuid.split('-')[0].slice(-1);
    console.log(`   0x000${suffix}`);
  }
  
  const writeChar = chars.find(c => c.properties.write);
  
  // Subscribe to all
  const counts = new Map<string, { count: number; lengths: Map<number, number>; firstBytes: number[] }>();
  
  for (const ch of notifyChars) {
    const suffix = ch.uuid.split('-')[0].slice(-1);
    counts.set(suffix, { count: 0, lengths: new Map(), firstBytes: [] });
    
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
      if (stats.firstBytes.length < 10) {
        stats.firstBytes.push(value.byteLength > 0 ? value.getUint8(0) : -1);
      }
      
      if (stats.count <= 3) {
        console.log(`[0x000${suffix}] ${hex.substring(0, 70)}...`);
      }
    });
  }
  
  // Send sequence
  if (writeChar) {
    const seq = getSequence(mode);
    console.log(`\n📤 Sequence:`);
    for (const step of seq) {
      const hex = Array.from(step.cmd).map(b => '0x' + b.toString(16).padStart(2, '0')).join(' ');
      console.log(`   → ${hex} (${step.label})`);
      await writeChar.writeValueWithResponse(step.cmd.buffer as ArrayBuffer);
      if (step.delay > 0) await sleep(step.delay);
    }
  }
  
  console.log(`\n⏱️  Collecting for ${durationSec} seconds...`);
  await sleep(durationSec * 1000);
  
  // Stop
  console.log('\n🛑 Stopping...');
  if (writeChar) {
    await writeChar.writeValueWithResponse(new Uint8Array([0x02]).buffer as ArrayBuffer);
  }
  await gatt.disconnect();
  stream.end();
  
  // Report
  console.log(`\n📊 Report`);
  console.log(`========`);
  for (const [suffix, stats] of counts) {
    console.log(`\n0x000${suffix}: ${stats.count} packets`);
    console.log('  Lengths:');
    for (const [len, cnt] of [...stats.lengths.entries()].sort((a, b) => b[1] - a[1])) {
      console.log(`    ${len} bytes: ${cnt}`);
    }
    if (stats.firstBytes.length > 0) {
      console.log(`  First bytes (first ${stats.firstBytes.length} pkts): ${stats.firstBytes.map(b => '0x' + b.toString(16).padStart(2, '0')).join(' ')}`);
    }
  }
  console.log(`\n💾 Saved to: ${outFile}\n`);
}

main().catch(e => {
  console.error(e);
  process.exit(1);
});
