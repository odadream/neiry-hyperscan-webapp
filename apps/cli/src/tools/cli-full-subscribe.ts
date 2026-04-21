#!/usr/bin/env node
/**
 * CLI Full Subscribe - subscribe to ALL characteristics like SDK does
 * Maybe subscribing to 0x0008 (silent char) triggers something?
 */

import { Bluetooth } from 'webbluetooth';

const SERVICE = '7e400001-b534-f393-68a9-e50e24dcca95';
const CHAR_WRITE = '7e400003-b534-f393-68a9-e50e24dcca95';

function sleep(ms: number): Promise<void> {
  return new Promise(r => setTimeout(r, ms));
}

async function main() {
  console.log('='.repeat(60));
  console.log('CLI FULL SUBSCRIBE TEST');
  console.log('='.repeat(60));
  console.log('Subscribe to ALL notify characteristics before start');
  console.log('WATCH FOR RED LED!');
  console.log('='.repeat(60));
  console.log();

  const bt = new Bluetooth({ scanTime: 10 });
  const device = await bt.requestDevice({
    filters: [{ namePrefix: 'Headband' }],
    optionalServices: [SERVICE],
  });

  console.log('Found: ' + device.name);
  console.log('Connecting...');
  const gatt = await device.gatt.connect();
  console.log('Connected!');

  const service = await gatt.getPrimaryService(SERVICE);
  const chars = await service.getCharacteristics();
  const writeChar = chars.find(c => c.properties.write)!;

  console.log('\nCharacteristics found:');
  for (const ch of chars) {
    const suffix = ch.uuid.split('-')[0].slice(-1);
    console.log(`  0x000${suffix}: write=${ch.properties.write} notify=${ch.properties.notify} read=${ch.properties.read}`);
  }

  // Subscribe to ALL notify characteristics
  console.log('\nSubscribing to ALL notify characteristics...');
  for (const ch of chars) {
    if (ch.properties.notify) {
      const suffix = ch.uuid.split('-')[0].slice(-1);
      await ch.startNotifications();
      ch.addEventListener('characteristicvaluechanged', (e: any) => {
        const val = e.target.value as DataView;
        console.log(`  [0x000${suffix}] ${val.byteLength} bytes`);
      });
      console.log(`  Subscribed to 0x000${suffix}`);
    }
  }

  // Send power down
  console.log('\nSending power down...');
  await writeChar.writeValueWithResponse(new Uint8Array([0x01]).buffer as ArrayBuffer);
  await sleep(1200);

  // Send idle
  console.log('Sending idle...');
  await writeChar.writeValueWithResponse(new Uint8Array([0x02]).buffer as ArrayBuffer);
  await sleep(50);

  // Send settings
  console.log('Sending settings...');
  const settings = new Uint8Array([0x08, 0x01, 0x03, 0x01, 0x03, 0x01, 0x03, 0x01, 0x03, 0x01, 0x01, 0x01, 0x01, 0x01]);
  await writeChar.writeValueWithResponse(settings.buffer as ArrayBuffer);
  await sleep(50);

  // Send start
  console.log('\nSending START (0x03)...');
  console.log('WATCH LED!');
  await writeChar.writeValueWithResponse(new Uint8Array([0x03]).buffer as ArrayBuffer);

  // Collect for 5 seconds
  console.log('Collecting for 5 seconds...');
  await sleep(5000);

  // Stop
  console.log('\nSending STOP (0x02)...');
  await writeChar.writeValueWithResponse(new Uint8Array([0x02]).buffer as ArrayBuffer);

  // Disconnect
  console.log('Disconnecting...');
  await gatt.disconnect();

  console.log('\n' + '='.repeat(60));
  console.log('TEST COMPLETE');
  console.log('='.repeat(60));
  console.log('\nReport: Did RED LED turn on?');
}

main().catch(e => {
  console.error(e);
  process.exit(1);
});
