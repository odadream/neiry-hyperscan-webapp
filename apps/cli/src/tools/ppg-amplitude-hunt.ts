#!/usr/bin/env node
/**
 * PPG Amplitude Hunt — try to find settings bytes that control PPG LED amplitude
 * Based on SDK showing PPG red amplitude = 42 when Cardio is active
 * 
 * Theory: Settings packet may contain PPG amplitude configuration
 * 14 bytes: [0x08, 0x01, 0x03, 0x01, 0x03, 0x01, 0x03, 0x01, 0x03, 0x01, 0x01, 0x01, 0x01, 0xXX]
 * Maybe one of bytes controls amplitude?
 */

import { Bluetooth } from 'webbluetooth';

const SERVICE = '7e400001-b534-f393-68a9-e50e24dcca95';
const CHAR_WRITE = '7e400003-b534-f393-68a9-e50e24dcca95';

function sleep(ms: number): Promise<void> {
  return new Promise(r => setTimeout(r, ms));
}

async function testVariant(
  name: string,
  settingsBytes: number[],
  commands: number[]
): Promise<{ name: string; packets7: number; packets8: number }> {
  console.log(`\n${'='.repeat(60)}`);
  console.log(`TEST: ${name}`);
  console.log(`Settings: ${settingsBytes.map(b => '0x' + b.toString(16).padStart(2, '0')).join(' ')}`);
  console.log(`Commands: ${commands.map(c => '0x' + c.toString(16).padStart(2, '0')).join(' → ')}`);
  console.log('👁️  WATCH FOR RED LED!');
  console.log(`${'='.repeat(60)}`);

  const bt = new Bluetooth({ scanTime: 10 });
  const device = await bt.requestDevice({
    filters: [{ namePrefix: 'Headband' }],
    optionalServices: [SERVICE],
  });

  const gatt = await device.gatt.connect();
  const service = await gatt.getPrimaryService(SERVICE);
  const chars = await service.getCharacteristics();
  const writeChar = chars.find(c => c.properties.write)!;
  const notifyChars = chars.filter(c => c.properties.notify);

  const counts = { '7': 0, '8': 0 };
  for (const ch of notifyChars) {
    const suffix = ch.uuid.split('-')[0].slice(-1);
    if (suffix !== '7' && suffix !== '8') continue;
    await ch.startNotifications();
    ch.addEventListener('characteristicvaluechanged', () => {
      counts[suffix as '7' | '8']++;
    });
  }

  // Power down
  await writeChar.writeValueWithResponse(new Uint8Array([0x01]).buffer as ArrayBuffer);
  await sleep(1200);

  // Idle
  await writeChar.writeValueWithResponse(new Uint8Array([0x02]).buffer as ArrayBuffer);
  await sleep(50);

  // Settings
  await writeChar.writeValueWithResponse(new Uint8Array(settingsBytes).buffer as ArrayBuffer);
  await sleep(50);

  // Commands
  for (const cmd of commands) {
    await writeChar.writeValueWithResponse(new Uint8Array([cmd]).buffer as ArrayBuffer);
    await sleep(50);
  }

  // Collect
  await sleep(5000);

  // Stop
  await writeChar.writeValueWithResponse(new Uint8Array([0x02]).buffer as ArrayBuffer);
  await gatt.disconnect();

  console.log(`📊 0x0007 packets: ${counts['7']}, 0x0008 packets: ${counts['8']}`);
  
  return { name, packets7: counts['7'], packets8: counts['8'] };
}

async function main() {
  console.log('🔬 PPG Amplitude Hunt');
  console.log('Testing if settings bytes control PPG LED amplitude');
  console.log('SDK shows red amplitude = 42 when Cardio is active');
  console.log('');

  const base = [0x08, 0x01, 0x03, 0x01, 0x03, 0x01, 0x03, 0x01, 0x03, 0x01, 0x01, 0x01, 0x01];

  // Test 1: Standard (baseline)
  await testVariant('Baseline (last=0x01)', [...base, 0x01], [0x01, 0x02, 0x03]);
  await sleep(3000);

  // Test 2: Try amplitude-like values in different positions
  // Theory: byte[1] might be amplitude (0x01 = default, try 0x2A = 42)
  const amp42 = [...base];
  amp42[1] = 0x2A; // 42 = SDK red amplitude
  await testVariant('byte[1]=0x2A (amplitude 42?)', [...amp42, 0x01], [0x01, 0x02, 0x03]);
  await sleep(3000);

  // Test 3: Try last byte = 0x2A
  await testVariant('last=0x2A', [...base, 0x2A], [0x01, 0x02, 0x03]);
  await sleep(3000);

  // Test 4: Try byte[5] = 0x2A (position of 0x03 pattern)
  const amp42_5 = [...base];
  amp42_5[5] = 0x2A;
  await testVariant('byte[5]=0x2A', [...amp42_5, 0x01], [0x01, 0x02, 0x03]);
  await sleep(3000);

  // Test 5: Try all bytes = 0x2A except first and last
  const all42 = base.map((b, i) => (i === 0 || i === 13) ? b : 0x2A);
  await testVariant('Most bytes=0x2A', [...all42, 0x01], [0x01, 0x02, 0x03]);
  await sleep(3000);

  // Test 6: Try settings with 0x05 last byte + amplitude
  const amp42_05 = [...base];
  amp42_05[1] = 0x2A;
  await testVariant('byte[1]=0x2A, last=0x05', [...amp42_05, 0x05], [0x01, 0x02, 0x03]);
  await sleep(3000);

  // Test 7: Try longer settings packet (15 bytes) with amplitude
  const longSettings = [...base, 0x2A, 0x01]; // 15 bytes
  await testVariant('15-byte settings with 0x2A', longSettings, [0x01, 0x02, 0x03]);
  await sleep(3000);

  // Test 8: Try 0x00 as amplitude (off)
  const amp00 = [...base];
  amp00[1] = 0x00;
  await testVariant('byte[1]=0x00 (amplitude 0?)', [...amp00, 0x01], [0x01, 0x02, 0x03]);
  await sleep(3000);

  console.log('\n✅ Amplitude hunt complete!');
  console.log('Report which tests turned on the RED LED');
}

main().catch(e => {
  console.error(e);
  process.exit(1);
});
