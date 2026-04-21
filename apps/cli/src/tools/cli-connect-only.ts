#!/usr/bin/env node
/**
 * CLI Connect-Only Test
 * Just connect to device and observe if LED turns on
 * Compare with SDK behavior
 */

import { Bluetooth } from 'webbluetooth';

const SERVICE = '7e400001-b534-f393-68a9-e50e24dcca95';

function sleep(ms: number): Promise<void> {
  return new Promise(r => setTimeout(r, ms));
}

async function main() {
  console.log('='.repeat(60));
  console.log('CLI CONNECT-ONLY TEST');
  console.log('='.repeat(60));
  console.log('Just connecting to device, no commands sent.');
  console.log('SDK turns on LED with just connect.');
  console.log('Does CLI do the same?');
  console.log('WATCH THE DEVICE FOR RED LED!');
  console.log('='.repeat(60));
  console.log();

  const bt = new Bluetooth({ scanTime: 10 });
  
  console.log('Scanning...');
  const device = await bt.requestDevice({
    filters: [{ namePrefix: 'Headband' }],
    optionalServices: [SERVICE],
  });

  console.log('Found: ' + device.name);
  console.log('Connecting...');
  console.log('WATCH LED NOW!');
  
  const gatt = await device.gatt.connect();
  
  console.log('Connected!');
  console.log('Waiting 5 seconds...');
  await sleep(5000);
  
  console.log('\nDisconnecting...');
  await gatt.disconnect();
  
  console.log('\n' + '='.repeat(60));
  console.log('TEST COMPLETE');
  console.log('='.repeat(60));
  console.log('\nPlease report: Did RED LED turn on during connection?');
}

main().catch(e => {
  console.error(e);
  process.exit(1);
});
