#!/usr/bin/env node
/**
 * Packet Analyzer — analyze raw BLE dump files
 * Usage: npx tsx src/tools/packet-analyzer.ts <dump.hexl>
 */

import * as fs from 'fs';
import * as path from 'path';

interface Packet {
  timestamp: number;
  deviceId: string;
  bytes: number[];
}

function parseHexl(filePath: string): Packet[] {
  const lines = fs.readFileSync(filePath, 'utf-8').split('\n');
  const packets: Packet[] = [];
  for (const line of lines) {
    if (line.startsWith('#') || line.startsWith('---') || line.trim() === '') continue;
    const parts = line.trim().split(' ');
    if (parts.length < 4) continue;
    const ts = parseFloat(parts[0]);
    const dev = parts[1];
    const bytes = parts.slice(2).map(b => parseInt(b, 16));
    packets.push({ timestamp: ts, deviceId: dev, bytes });
  }
  return packets;
}

function analyze(packets: Packet[]) {
  const devices = [...new Set(packets.map(p => p.deviceId))];
  console.log(`\n📊 Packet Analyzer Report`);
  console.log(`=========================`);
  console.log(`Total packets: ${packets.length}`);
  console.log(`Devices: ${devices.join(', ')}`);

  for (const dev of devices) {
    const devPkts = packets.filter(p => p.deviceId === dev);
    console.log(`\n📟 Device: ${dev} (${devPkts.length} packets)`);

    // Packet lengths
    const lengths = new Map<number, number>();
    for (const p of devPkts) {
      const len = p.bytes.length;
      lengths.set(len, (lengths.get(len) || 0) + 1);
    }
    console.log(`  Packet lengths:`);
    for (const [len, count] of [...lengths.entries()].sort((a, b) => b[1] - a[1])) {
      console.log(`    ${len} bytes: ${count} packets`);
    }

    // Structure analysis (assuming 108-byte EEG packets)
    const eegPkts = devPkts.filter(p => p.bytes.length === 108);
    if (eegPkts.length > 0) {
      console.log(`  EEG Packet Structure (108 bytes):`);
      console.log(`    [0-3]   = 32-bit little-endian counter (seq = counter & 0xFF, increments by 8 per packet)`);
      console.log(`    [4-107] = 8 EEG samples × [marker(1) + 4ch×3bytes]`);

      // Seq counter pattern
      const seqs = eegPkts.slice(0, 64).map(p => p.bytes[0]);
      console.log(`  First 64 seq values: ${seqs.map(s => s.toString(16).padStart(2, '0')).join(' ')}`);

      // Counter progression
      console.log(`  Counter progression (every 32nd packet):`);
      for (let i = 0; i < Math.min(eegPkts.length, 320); i += 32) {
        const p = eegPkts[i];
        const counter = p.bytes[0] | (p.bytes[1] << 8) | (p.bytes[2] << 16) | (p.bytes[3] << 24);
        console.log(`    Pkt ${i.toString().padStart(4)}: seq=0x${p.bytes[0].toString(16).padStart(2, '0')} counter=${counter}`);
      }

      // Marker validation
      let validMarkers = 0;
      let totalFrames = 0;
      for (const p of eegPkts.slice(0, 100)) {
        for (let off = 4; off + 12 <= p.bytes.length; off += 13) {
          totalFrames++;
          if (p.bytes[off] === 0x00) validMarkers++;
        }
      }
      console.log(`  Marker validation (first 100 pkts): ${validMarkers}/${totalFrames} frames with marker=0x00 (${((validMarkers/totalFrames)*100).toFixed(1)}%)`);

      // Sample rate estimation
      if (eegPkts.length >= 64) {
        const dt = (eegPkts[63].timestamp - eegPkts[0].timestamp) / 1000000; // seconds
        const samples = 64 * 8; // 64 packets × 8 samples
        const rate = samples / dt;
        console.log(`  Estimated sample rate: ${rate.toFixed(1)} Hz (expected: 250 Hz)`);
      }

      // Check for non-EEG packets (different first byte patterns)
      const firstBytes = new Map<number, number>();
      for (const p of devPkts) {
        const fb = p.bytes[0];
        firstBytes.set(fb, (firstBytes.get(fb) || 0) + 1);
      }
      const nonEeg = [...firstBytes.entries()].filter(([b, _]) => b > 0xF8 || (b % 8 !== 0));
      if (nonEeg.length > 0) {
        console.log(`  ⚠️ Non-standard first bytes detected:`);
        for (const [b, count] of nonEeg) {
          console.log(`    0x${b.toString(16).padStart(2, '0')}: ${count} packets`);
        }
      }
    }
  }

  // Interleaved analysis (both devices)
  if (devices.length === 2) {
    console.log(`\n🔄 Interleaving Analysis`);
    const pkts1 = packets.filter(p => p.deviceId === devices[0]);
    const pkts2 = packets.filter(p => p.deviceId === devices[1]);
    const ratio = pkts1.length / pkts2.length;
    console.log(`  ${devices[0]}: ${pkts1.length} pkts`);
    console.log(`  ${devices[1]}: ${pkts2.length} pkts`);
    console.log(`  Ratio: ${ratio.toFixed(2)} (expected ~1.0 for equal sampling)`);
  }

  console.log(`\n✅ Analysis complete\n`);
}

function main() {
  const args = process.argv.slice(2);
  const filePath = args[0] || (() => {
    const dataDir = path.join(process.cwd(), 'data');
    const files = fs.readdirSync(dataDir)
      .filter(f => f.endsWith('.hexl'))
      .map(f => ({ name: f, path: path.join(dataDir, f), mtime: fs.statSync(path.join(dataDir, f)).mtime }))
      .sort((a, b) => b.mtime.getTime() - a.mtime.getTime());
    if (files.length === 0) {
      console.error('No .hexl files found in data/');
      process.exit(1);
    }
    return files[0].path;
  })();

  console.log(`Reading: ${filePath}`);
  const packets = parseHexl(filePath);
  analyze(packets);
}

main();
