import asyncio
from bleak import BleakClient

MAC = "C0:33:3E:E4:E5:1C"
SERVICE_UUID = "7e400001-b534-f393-68a9-e50e24dcca95"
WRITE_UUID = "7e400003-b534-f393-68a9-e50e24dcca95"
NOTIFY_UUID = "7e400004-b534-f393-68a9-e50e24dcca95"

SETTINGS = bytes([0x08, 0x01, 0x03, 0x01, 0x03, 0x01, 0x03, 0x01, 0x03, 0x01, 0x01, 0x01, 0x01, 0x01])

def notification_handler(sender, data):
    print(f"Notify from {sender}: len={len(data)} data={data.hex()[:32]}...")

async def main():
    print(f"Connecting to {MAC}...")
    async with BleakClient(MAC) as client:
        print(f"Connected: {client.is_connected}")
        services = client.services
        for s in services:
            print(f"Service: {s.uuid}")
            for c in s.characteristics:
                print(f"  Char: {c.uuid} props={c.properties}")
        
        # Write settings
        print("Writing settings...")
        await client.write_gatt_char(WRITE_UUID, SETTINGS, response=True)
        await asyncio.sleep(0.5)
        
        # Enable notify
        print("Enabling notify...")
        await client.start_notify(NOTIFY_UUID, notification_handler)
        
        # Start signal
        print("Sending start signal...")
        await client.write_gatt_char(WRITE_UUID, b'\x03', response=True)
        
        print("Listening for 10 seconds...")
        await asyncio.sleep(10)
        
        await client.stop_notify(NOTIFY_UUID)
        print("Done")

asyncio.run(main())
