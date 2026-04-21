#!/usr/bin/env node
/**
 * CLI Cardio Mimic - try to replicate SDK's Cardio+start sequence via BLE
 * Based on discovery: Cardio must be created BEFORE start() for LED to turn on
 * 
 * Theory: SDK sends a hidden command when Cardio is created,
 * then start() activates it.
 */

import { Bluetooth } from 'webbluetooth';

const SERVICE = '7e400001-b534-f393-68a9-e50e24dcca95';
const CHAR_WRITE = '7e400003-b534-f393-68a9-e50e24dcca95';

function sleep(ms: number): Promise<void> {
  return new Promise(r => setTimeout(r, ms));
}

async function testSequence(
  name: string,
  beforeStart: number[],
  startCmd: number = 0x03
): Promise<void> {
  console.log(`\n${'='.repeat(60)}`);
  console.log(`TEST: ${name}`);
  console.log(`Before start: ${beforeStart.map(c => '0x' + c.toString(16).padStart(2, '0')).join(' ')}`);
  console.log(`Start: 0x${startCmd.toString(16)}`);
  console.log('WATCH FOR RED LED!');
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

  // Power down
  await writeChar.writeValueWithResponse(new Uint8Array([0x01]).buffer as ArrayBuffer);
  await sleep(1200);

  // Idle
  await writeChar.writeValueWithResponse(new Uint8Array([0x02]).buffer as ArrayBuffer);
  await sleep(50);

  // Settings
  const settings = new Uint8Array([0x08, 0x01, 0x03, 0x01, 0x03, 0x01, 0x03, 0x01, 0x03, 0x01, 0x01, 0x01, 0x01, 0x01]);
  await writeChar.writeValueWithResponse(settings.buffer as ArrayBuffer);
  await sleep(50);

  // Commands before start
  for (const cmd of beforeStart) {
    await writeChar.writeValueWithResponse(new Uint8Array([cmd]).buffer as ArrayBuffer);
    await sleep(50);
  }

  // Start
  await writeChar.writeValueWithResponse(new Uint8Array([startCmd]).buffer as ArrayBuffer);

  // Collect for 5 seconds
  console.log('Collecting for 5 seconds...');
  await sleep(5000);

  // Stop
  await writeChar.writeValueWithResponse(new Uint8Array([0x02]).buffer as ArrayBuffer);
  await gatt.disconnect();

  console.log('\nTest complete. Report: Did RED LED turn on?');
}

async function main() {
  console.log('='.repeat(60));
  console.log('CLI CARDIO MIMIC TEST');
  console.log('='.repeat(60));
  console.log('Trying to find BLE command that activates PPG LED');
  console.log('SDK requires Cardio BEFORE start()');
  console.log();

  // Test 1: Standard (baseline)
  await testSequence('Standard (no extra)', []);
  await sleep(3000);

  // Test 2: 0x05 before start (MEMS cmd)
  await testSequence('0x05 before start', [0x05]);
  await sleep(3000);

  // Test 3: 0x07 before start (PPG cmd)
  await testSequence('0x07 before start', [0x07]);
  await sleep(3000);

  // Test 4: 0x05 + 0x07 before start
  await testSequence('0x05 + 0x07 before start', [0x05, 0x07]);
  await sleep(3000);

  // Test 5: Try 0x06 (StopPPG?) before start
  await testSequence('0x06 before start', [0x06]);
  await sleep(3000);

  // Test 6: Try 0x04 (StopMEMS?) before start
  await testSequence('0x04 before start', [0x04]);
  await sleep(3000);

  // Test 7: Power down then 0x07 then start
  await testSequence('Power down + 0x07', [0x01, 0x07]);
  await sleep(3000);

  // Test 8: Try multiple 0x07
  await testSequence('Triple 0x07', [0x07, 0x07, 0x07]);
  await sleep(3000);

  console.log('\n' + '='.repeat(60));
  console.log('ALL TESTS COMPLETE');
  console.log('='.repeat(60));
  console.log('\nReport which tests turned on the RED LED');
}

main().catch(e => {
  console.error(e);
  process.exit(1);
});
