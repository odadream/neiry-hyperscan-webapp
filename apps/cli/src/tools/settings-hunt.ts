#!/usr/bin/env node
/**
 * Settings Hunt — try different settings packets to activate PPG/MEMS
 * Hypothesis: SDK modifies settings packet to enable MEMS/PPG
 */

import { Bluetooth } from 'webbluetooth';

const SERVICE = '7e400001-b534-f393-68a9-e50e24dcca95';

function sleep(ms: number): Promise<void> {
  return new Promise(r => setTimeout(r, ms));
}

function buf2hex(buf: DataView): string {
  return Array.from(new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength))
    .map(b => b.toString(16).padStart(2, '0')).join(' ');
}

const BASE_SETTINGS = [0x08, 0x01, 0x03, 0x01, 0x03, 0x01, 0x03, 0x01, 0x03, 0x01, 0x01, 0x01, 0x01, 0x01];

// Variants to test
const SETTINGS_VARIANTS = [
  { name: 'Base (original)', bytes: BASE_SETTINGS },
  { name: 'Last byte = 0x05 (MEMS?)', bytes: [...BASE_SETTINGS.slice(0, 13), 0x05] },
  { name: 'Last byte = 0x07 (PPG?)', bytes: [...BASE_SETTINGS.slice(0, 13), 0x07] },
  { name: 'Last byte = 0x03 (Signal?)', bytes: [...BASE_SETTINGS.slice(0, 13), 0x03] },
  { name: 'Byte 11 = 0x05', bytes: [...BASE_SETTINGS.slice(0, 10), 0x05, ...BASE_SETTINGS.slice(11)] },
  { name: 'Byte 11 = 0x07', bytes: [...BASE_SETTINGS.slice(0, 10), 0x07, ...BASE_SETTINGS.slice(11)] },
  { name: 'All 0x01 -> 0x03', bytes: BASE_SETTINGS.map(b => b === 0x01 ? 0x03 : b) },
  { name: 'Length 15, append 0x05', bytes: [...BASE_SETTINGS, 0x05] },
  { name: 'Length 15, append 0x07', bytes: [...BASE_SETTINGS, 0x07] },
  { name: 'Length 16, append 0x05 0x07', bytes: [...BASE_SETTINGS, 0x05, 0x07] },
];

async function main() {
  const variantIdx = process.argv.includes('--variant') 
    ? parseInt(process.argv[process.argv.indexOf('--variant') + 1]) 
    : -1;

  if (variantIdx < 0 || variantIdx >= SETTINGS_VARIANTS.length) {
    console.log('Settings Hunt — try different settings packets');
    console.log('Usage: npx tsx src/tools/settings-hunt.ts --variant <n> [--duration <sec>]\n');
    SETTINGS_VARIANTS.forEach((v, i) => {
      console.log(`  ${i}: ${v.name}`);
      console.log(`     ${v.bytes.map(b => '0x' + b.toString(16).padStart(2, '0')).join(' ')}`);
    });
    console.log('\nWATCH FOR RED LED!');
    return;
  }

  const variant = SETTINGS_VARIANTS[variantIdx];
  const durationSec = process.argv.includes('--duration')
    ? parseInt(process.argv[process.argv.indexOf('--duration') + 1])
    : 10;

  console.log(`Testing variant ${variantIdx}: ${variant.name}`);
  console.log(`Bytes: ${variant.bytes.map(b => '0x' + b.toString(16).padStart(2, '0')).join(' ')}`);
  console.log(`Duration: ${durationSec}s`);
  console.log('WATCH FOR RED LED!\n');

  const bt = new Bluetooth({ scanTime: 15 });
  const device = await bt.requestDevice({
    filters: [{ namePrefix: 'Headband' }],
    optionalServices: [SERVICE],
  });

  console.log(`Device: ${device.name}\n`);
  const gatt = await device.gatt.connect();
  const service = await gatt.getPrimaryService(SERVICE);
  const chars = await service.getCharacteristics();
  const writeChar = chars.find(c => c.properties.write);
  const notifyChars = chars.filter(c => c.properties.notify);

  // Subscribe to all
  const packets: Record<string, number> = {};
  for (const ch of notifyChars) {
    const suffix = ch.uuid.split('-')[0].slice(-1);
    packets[suffix] = 0;
    await ch.startNotifications();
    ch.addEventListener('characteristicvaluechanged', (event: Event) => {
      const target = event.target as any;
      const value = target.value as DataView;
      if (!value) return;
      packets[suffix]++;
    });
  }

  // Send sequence with variant settings
  console.log('Sending sequence...');
  await writeChar!.writeValueWithResponse(new Uint8Array([0x01]).buffer as ArrayBuffer);
  await sleep(1200);
  await writeChar!.writeValueWithResponse(new Uint8Array([0x02]).buffer as ArrayBuffer);
  await sleep(50);
  await writeChar!.writeValueWithResponse(new Uint8Array(variant.bytes).buffer as ArrayBuffer);
  await sleep(50);
  await writeChar!.writeValueWithResponse(new Uint8Array([0x03]).buffer as ArrayBuffer);

  console.log(`Collecting for ${durationSec}s...`);
  await sleep(durationSec * 1000);

  console.log('\nResults:');
  for (const [suffix, count] of Object.entries(packets)) {
    console.log(`  0x000${suffix}: ${count} packets`);
  }

  await writeChar!.writeValueWithResponse(new Uint8Array([0x02]).buffer as ArrayBuffer);
  await gatt.disconnect();
  console.log('\nDone!');
}

main().catch(e => {
  console.error(e);
  process.exit(1);
});
