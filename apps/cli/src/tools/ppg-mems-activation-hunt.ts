#!/usr/bin/env node
/**
 * PPG/MEMS Activation Hunt — try different command sequences to activate PPG/MEMS
 * Reads characteristics before and after commands to detect state changes.
 * Watches for red LED (PPG) activation.
 * 
 * Usage: npx tsx src/tools/ppg-mems-activation-hunt.ts [--mode <mode>]
 * Modes: ppg, mems, both, ppg-before-signal, mems-before-signal
 */

import { Bluetooth } from 'webbluetooth';

const SERVICE_UUID = '7e400001-b534-f393-68a9-e50e24dcca95';
const CHAR_BATTERY = '7e400002-b534-f393-68a9-e50e24dcca95';
const CHAR_WRITE = '7e400003-b534-f393-68a9-e50e24dcca95';
const CHAR_EEG = '7e400004-b534-f393-68a9-e50e24dcca95';
const CHAR_RESIST = '7e400005-b534-f393-68a9-e50e24dcca95';
const CHAR_UNK7 = '7e400007-b534-f393-68a9-e50e24dcca95';
const CHAR_UNK8 = '7e400008-b534-f393-68a9-e50e24dcca95';

const SETTINGS = new Uint8Array([0x08, 0x01, 0x03, 0x01, 0x03, 0x01, 0x03, 0x01, 0x03, 0x01, 0x01, 0x01, 0x01, 0x01]);

function sleep(ms: number): Promise<void> {
  return new Promise(r => setTimeout(r, ms));
}

function buf2hex(buf: DataView | ArrayBuffer | Uint8Array | null | undefined): string {
  if (!buf) return '(null)';
  let bytes: Uint8Array;
  if (buf instanceof DataView) {
    const buffer = buf.buffer;
    const offset = buf.byteOffset || 0;
    const length = buf.byteLength || 0;
    bytes = new Uint8Array(buffer, offset, length);
  }
  else if (buf instanceof ArrayBuffer) bytes = new Uint8Array(buf);
  else bytes = buf;
  return Array.from(bytes).map(b => b.toString(16).padStart(2, '0')).join(' ');
}

async function readChar(char: any, label: string): Promise<string> {
  try {
    const value = await char.readValue();
    return buf2hex(value);
  } catch (e) {
    return `(read failed: ${e})`;
  }
}

async function sendCommand(charWrite: any, cmd: number, label: string) {
  const data = new Uint8Array([cmd]);
  await charWrite.writeValue(data);
  console.log(`  → ${label} (0x${cmd.toString(16).padStart(2, '0')})`);
}

async function main() {
  const mode = process.argv.includes('--mode') 
    ? process.argv[process.argv.indexOf('--mode') + 1] 
    : 'ppg';

  console.log(`🔬 PPG/MEMS Activation Hunt — mode=${mode}`);
  console.log('👁️  WATCH THE DEVICE: Does the red LED turn on?\n');

  const bt = new Bluetooth({ scanTime: 15 });
  const device = await bt.requestDevice({
    filters: [{ namePrefix: 'Headband' }],
    optionalServices: [SERVICE_UUID],
  });

  console.log(`📟 Device: ${device.name} (${device.id})\n`);
  const gatt = await device.gatt.connect();

  const service = await gatt.getPrimaryService(SERVICE_UUID);
  const charBattery = await service.getCharacteristic(CHAR_BATTERY);
  const charWrite = await service.getCharacteristic(CHAR_WRITE);
  const charEeg = await service.getCharacteristic(CHAR_EEG);
  const charResist = await service.getCharacteristic(CHAR_RESIST);
  const charUnk7 = await service.getCharacteristic(CHAR_UNK7);
  const charUnk8 = await service.getCharacteristic(CHAR_UNK8);

  // Helper to read all readable characteristics
  async function readAll(label: string) {
    console.log(`\n📖 ${label}`);
    console.log(`  Battery (0x0002): ${await readChar(charBattery, 'battery')}`);
    console.log(`  EEG (0x0004):     ${await readChar(charEeg, 'eeg')}`);
    console.log(`  Resist (0x0005):  ${await readChar(charResist, 'resist')}`);
    console.log(`  Unk7 (0x0007):    ${await readChar(charUnk7, 'unk7')}`);
    console.log(`  Unk8 (0x0008):    ${await readChar(charUnk8, 'unk8')}`);
  }

  // Read baseline
  await readAll('Baseline (before any commands)');

  // Send sequence based on mode
  console.log(`\n📤 Sending sequence for mode: ${mode}`);

  if (mode === 'ppg') {
    await sendCommand(charWrite, 0x01, 'POWER_DOWN');
    await sleep(1200);
    await sendCommand(charWrite, 0x02, 'GO_IDLE');
    await sleep(50);
    await charWrite.writeValue(SETTINGS);
    console.log('  → SETTINGS packet');
    await sleep(50);
    await sendCommand(charWrite, 0x03, 'START_SIGNAL');
    await sleep(50);
    await sendCommand(charWrite, 0x07, 'START_PPG');
  } else if (mode === 'ppg-before-signal') {
    // Try PPG BEFORE signal
    await sendCommand(charWrite, 0x01, 'POWER_DOWN');
    await sleep(1200);
    await sendCommand(charWrite, 0x02, 'GO_IDLE');
    await sleep(50);
    await charWrite.writeValue(SETTINGS);
    console.log('  → SETTINGS packet');
    await sleep(50);
    await sendCommand(charWrite, 0x07, 'START_PPG');
    await sleep(500);
    await sendCommand(charWrite, 0x03, 'START_SIGNAL');
  } else if (mode === 'mems') {
    await sendCommand(charWrite, 0x01, 'POWER_DOWN');
    await sleep(1200);
    await sendCommand(charWrite, 0x02, 'GO_IDLE');
    await sleep(50);
    await charWrite.writeValue(SETTINGS);
    console.log('  → SETTINGS packet');
    await sleep(50);
    await sendCommand(charWrite, 0x03, 'START_SIGNAL');
    await sleep(50);
    await sendCommand(charWrite, 0x05, 'START_MEMS');
  } else if (mode === 'mems-before-signal') {
    await sendCommand(charWrite, 0x01, 'POWER_DOWN');
    await sleep(1200);
    await sendCommand(charWrite, 0x02, 'GO_IDLE');
    await sleep(50);
    await charWrite.writeValue(SETTINGS);
    console.log('  → SETTINGS packet');
    await sleep(50);
    await sendCommand(charWrite, 0x05, 'START_MEMS');
    await sleep(500);
    await sendCommand(charWrite, 0x03, 'START_SIGNAL');
  } else if (mode === 'both') {
    await sendCommand(charWrite, 0x01, 'POWER_DOWN');
    await sleep(1200);
    await sendCommand(charWrite, 0x02, 'GO_IDLE');
    await sleep(50);
    await charWrite.writeValue(SETTINGS);
    console.log('  → SETTINGS packet');
    await sleep(50);
    await sendCommand(charWrite, 0x03, 'START_SIGNAL');
    await sleep(50);
    await sendCommand(charWrite, 0x05, 'START_MEMS');
    await sleep(50);
    await sendCommand(charWrite, 0x07, 'START_PPG');
  } else if (mode === 'ppg-only') {
    await sendCommand(charWrite, 0x01, 'POWER_DOWN');
    await sleep(1200);
    await sendCommand(charWrite, 0x02, 'GO_IDLE');
    await sleep(50);
    await charWrite.writeValue(SETTINGS);
    console.log('  → SETTINGS packet');
    await sleep(50);
    await sendCommand(charWrite, 0x07, 'START_PPG');
  } else if (mode === 'custom') {
    // Try sending 0x07 immediately after power down
    await sendCommand(charWrite, 0x01, 'POWER_DOWN');
    await sleep(1200);
    await sendCommand(charWrite, 0x07, 'START_PPG');
    await sleep(500);
    await sendCommand(charWrite, 0x02, 'GO_IDLE');
    await sleep(50);
    await charWrite.writeValue(SETTINGS);
    console.log('  → SETTINGS packet');
    await sleep(50);
    await sendCommand(charWrite, 0x03, 'START_SIGNAL');
  }

  await sleep(500);
  await readAll('After sequence (before notify)');

  // Subscribe to ALL notify characteristics
  console.log('\n📡 Subscribing to all notify characteristics...');
  const packets: Record<string, { count: number; firstHex: string }> = {};

  async function subscribe(char: any, label: string) {
    await char.startNotifications();
    (char as any).on('valuechanged', (data: DataView) => {
      if (!packets[label]) {
        packets[label] = { count: 0, firstHex: '' };
      }
      packets[label].count++;
      if (packets[label].count === 1) {
        packets[label].firstHex = buf2hex(data);
      }
    });
  }

  await subscribe(charEeg, '0x0004_EEG');
  await subscribe(charResist, '0x0005_Resist');
  await subscribe(charUnk7, '0x0007_Unk');
  await subscribe(charUnk8, '0x0008_Unk');

  console.log('⏱️  Collecting for 15 seconds...');
  console.log('👁️  WATCH FOR RED LED!\n');
  await sleep(15000);

  console.log('\n📊 Results:');
  for (const [label, info] of Object.entries(packets)) {
    console.log(`  ${label}: ${info.count} packets, first: ${info.firstHex.substring(0, 60)}...`);
  }

  // Read again after collection
  await readAll('After collection');

  await gatt.disconnect();
  console.log('\n🔌 Disconnected');
}

main().catch(e => {
  console.error(e);
  process.exit(1);
});
