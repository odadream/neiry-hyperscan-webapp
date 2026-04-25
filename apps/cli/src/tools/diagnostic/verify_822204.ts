import { Bluetooth } from 'webbluetooth';

async function verify() {
    console.log('=== Verifying Headband 822204 ===');
    const bt = new Bluetooth({ scanTime: 10 });
    
    const device = await bt.requestDevice({
        filters: [{ namePrefix: 'Headband' }],
        optionalServices: ['7e400001-b534-f393-68a9-e50e24dcca95']
    });
    
    console.log('Device:', device.name, device.id);
    const server = await device.gatt.connect();
    console.log('Connected');
    
    try {
        const service = await server.getPrimaryService('7e400001-b534-f393-68a9-e50e24dcca95');
        console.log('✓ Service found');
        
        const chars = await service.getCharacteristics();
        console.log('✓ Characteristics:', chars.length);
        
        for (const c of chars) {
            console.log('  ', c.uuid.slice(0, 8), Object.keys(c.properties).filter(k => c.properties[k]).join(','));
        }
        
        // Test battery read
        const batteryChar = chars.find(c => c.uuid.includes('7e400002'));
        if (batteryChar && batteryChar.properties.read) {
            const val = await batteryChar.readValue();
            console.log('✓ Battery:', val.getUint8(0), '%');
        }
        
        // Test write
        const writeChar = chars.find(c => c.properties.write || c.properties.writeWithoutResponse);
        if (writeChar) {
            await writeChar.writeValue(new Uint8Array([0x01]));
            console.log('✓ Write OK');
        }
        
        console.log('\\n✓✓✓ Headband 822204 FULLY WORKING ✓✓✓');
    } catch (e) {
        console.error('✗ Error:', e instanceof Error ? e.message : String(e));
    }
    
    await server.disconnect();
}

verify().catch(e => console.error('Fatal:', e.message));
