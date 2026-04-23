import asyncio
from bleak import BleakClient

DEVICE = "FC:E3:27:DF:34:61"

async def test():
    print("=== Testing what works ===")
    async with BleakClient(DEVICE) as client:
        print(f"1. CONNECT: OK (MTU={client.mtu_size})")
        
        # 2. Services
        services = await client.get_services()
        print(f"2. SERVICES: {len(services.services)} services found")
        
        # 3. Battery
        for s in services:
            for c in s.characteristics:
                if "180f" in c.uuid.lower():
                    val = await client.read_gatt_char(c.uuid)
                    print(f"3. BATTERY: {val[0]}%")
        
        # 4. Command write (handle 0x001D)
        cmd_char = None
        for s in services:
            for c in s.characteristics:
                if c.handle == 0x001D:
                    cmd_char = c.uuid
                    break
        
        if cmd_char:
            await client.write_gatt_char(cmd_char, bytes([0x01]), response=False)
            print("4. COMMAND WRITE: OK (0x01 sent)")
        
        # 5. Subscribe to EEG
        eeg_char = None
        for s in services:
            for c in s.characteristics:
                if c.handle == 0x0018:
                    eeg_char = c.uuid
                    break
        
        if eeg_char:
            def cb(sender, data):
                print(f"5. EEG NOTIFY: {len(data)} bytes")
            
            await client.start_notify(eeg_char, cb)
            print("5. EEG SUBSCRIBE: OK")
            await asyncio.sleep(3)
            await client.stop_notify(eeg_char)
            print("5. EEG UNSUBSCRIBE: OK")
        
        print("\n=== All basic operations work ===")

asyncio.run(test())
