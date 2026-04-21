#!/usr/bin/env node
/**
 * BLE Discovery — enumerate all services and characteristics
 * Usage: npx tsx src/tools/ble-discovery.ts
 */

import { Bluetooth } from 'webbluetooth';

async function main() {
  console.log('🔍 BLE Service Discovery\n');
  
  const bt = new Bluetooth({ scanTime: 15 });
  
  console.log('Select a device...');
  const device = await bt.requestDevice({
    filters: [
      { namePrefix: 'Headband' },
      { namePrefix: 'Headphone' },
      { namePrefix: 'BrainBit' },
    ],
    optionalServices: ['7e400001-b534-f393-68a9-e50e24dcca95'],
  });
  
  console.log(`\n📟 Device: ${device.name}`);
  console.log(`   ID: ${device.id}`);
  console.log(`   Address: ${device.address || 'N/A'}`);
  
  const gatt = await device.gatt.connect();
  console.log(`\n🔗 Connected\n`);
  
  const services = await gatt.getPrimaryServices();
  console.log(`📡 Services found: ${services.length}\n`);
  
  for (const svc of services) {
    console.log(`Service: ${svc.uuid}`);
    try {
      const chars = await svc.getCharacteristics();
      for (const ch of chars) {
        const props: string[] = [];
        if (ch.properties.broadcast) props.push('broadcast');
        if (ch.properties.read) props.push('read');
        if (ch.properties.writeWithoutResponse) props.push('writeWithoutResponse');
        if (ch.properties.write) props.push('write');
        if (ch.properties.notify) props.push('notify');
        if (ch.properties.indicate) props.push('indicate');
        if (ch.properties.authenticatedSignedWrites) props.push('authSignedWrites');
        
        console.log(`  Characteristic: ${ch.uuid}`);
        console.log(`    Properties: ${props.join(', ')}`);
        
        // Try to read value if readable
        if (ch.properties.read) {
          try {
            const value = await ch.readValue();
            const hex = Array.from(new Uint8Array(value.buffer))
              .map(b => b.toString(16).padStart(2, '0'))
              .join(' ');
            console.log(`    Value: ${hex}`);
          } catch (e) {
            console.log(`    Value: (read failed)`);
          }
        }
      }
    } catch (e) {
      console.log(`  Error: ${e}`);
    }
    console.log('');
  }
  
  await gatt.disconnect();
  console.log('🔌 Disconnected');
}

main().catch(e => {
  console.error(e);
  process.exit(1);
});
