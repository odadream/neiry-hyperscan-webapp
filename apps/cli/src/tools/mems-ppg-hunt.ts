#!/usr/bin/env node
/**
 * MEMS/PPG Hunt — analyze raw dumps for non-EEG packet types
 * Usage: npx tsx src/tools/mems-ppg-hunt.ts <dump.hexl>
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
  console.log(`\n🔍 MEMS/PPG Hunt Report`);
  console.log(`=======================`);
  console.log(`Total packets: ${packets.length}`);
  console.log(`Devices: ${devices.join(', ')}`);

  for (const dev of devices) {
    const devPkts = packets.filter(p => p.deviceId === dev);
    console.log(`\n📟 Device: ${dev} (${devPkts.length} packets)`);

    // Group by packet length
    const byLength = new Map<number, number>();
    for (const p of devPkts) {
      byLength.set(p.bytes.length, (byLength.get(p.bytes.length) || 0) + 1);
    }
    console.log(`  Packet lengths:`);
    for (const [len, count] of [...byLength.entries()].sort((a, b) => b[1] - a[1])) {
      console.log(`    ${len} bytes: ${count} packets`);
    }

    // Analyze 108-byte packets (EEG) for mixed markers
    const eegPkts = devPkts.filter(p => p.bytes.length === 108);
    if (eegPkts.length > 0) {
      console.log(`\n  EEG Packet Analysis (108 bytes):`);

      // Check all markers
      const markerCounts = new Map<number, number>();
      for (const p of eegPkts) {
        for (let off = 4; off + 12 <= p.bytes.length; off += 13) {
          const m = p.bytes[off];
          markerCounts.set(m, (markerCounts.get(m) || 0) + 1);
        }
      }
      console.log(`    Markers found:`);
      for (const [marker, count] of [...markerCounts.entries()].sort((a, b) => b[1] - a[1])) {
        const pct = ((count / (eegPkts.length * 8)) * 100).toFixed(1);
        console.log(`      0x${marker.toString(16).padStart(2, '0')}: ${count} frames (${pct}%)`);
      }

      // Look for packets with non-0x00 markers
      const mixedPkts = eegPkts.filter(p => {
        for (let off = 4; off + 12 <= p.bytes.length; off += 13) {
          if (p.bytes[off] !== 0x00) return true;
        }
        return false;
      });

      if (mixedPkts.length > 0) {
        console.log(`\n    ⚠️  ${mixedPkts.length} packets with non-0x00 markers:`);
        for (const p of mixedPkts.slice(0, 10)) {
          const markers: number[] = [];
          for (let off = 4; off + 12 <= p.bytes.length; off += 13) {
            markers.push(p.bytes[off]);
          }
          console.log(`      seq=0x${p.bytes[0].toString(16).padStart(2, '0')} markers=[${markers.map(m => '0x' + m.toString(16).padStart(2, '0')).join(' ')}]`);
        }
      } else {
        console.log(`\n    ✅ All markers = 0x00 (pure EEG)`);
      }
    }

    // Look for packets with different lengths (potential MEMS/PPG)
    const nonEeg = devPkts.filter(p => p.bytes.length !== 108);
    if (nonEeg.length > 0) {
      console.log(`\n    ⚠️  Non-EEG packets found:`);
      const byLen = new Map<number, Packet[]>();
      for (const p of nonEeg) {
        if (!byLen.has(p.bytes.length)) byLen.set(p.bytes.length, []);
        byLen.get(p.bytes.length)!.push(p);
      }
      for (const [len, pkts] of byLen) {
        console.log(`      ${len} bytes: ${pkts.length} packets`);
        for (const p of pkts.slice(0, 3)) {
          console.log(`        ${p.bytes.slice(0, 20).map(b => b.toString(16).padStart(2, '0')).join(' ')}...`);
        }
      }
    }

    // Check for patterns in first bytes (potential packet type discriminator)
    console.log(`\n  First byte distribution (all packets):`);
    const firstBytes = new Map<number, number>();
    for (const p of devPkts) {
      const fb = p.bytes[0];
      firstBytes.set(fb, (firstBytes.get(fb) || 0) + 1);
    }
    for (const [fb, count] of [...firstBytes.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10)) {
      console.log(`    0x${fb.toString(16).padStart(2, '0')}: ${count} packets`);
    }
  }

  console.log(`\n✅ Hunt complete\n`);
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
