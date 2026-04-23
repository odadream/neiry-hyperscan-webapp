import asyncio
from bleak import BleakClient

MAC = "FC:E3:27:DF:34:61"

async def main():
    print("Connecting to " + MAC + "...")
    async with BleakClient(MAC) as client:
        print("Connected: " + str(client.is_connected))
        
        # List all characteristics
        print("\n=== Services ===")
        services = await client.get_services()
        for service in services:
            print("Service: " + service.uuid)
            for char in service.characteristics:
                print("  Char: " + char.uuid + " handle=" + str(char.handle) + " props=" + str(char.properties))
        
        # Try to write to handle 0x004C
        print("\n=== Writing to handle 0x004C ===")
        try:
            await client.write_gatt_char(0x004C, bytes([0x3C, 0x00, 0x00, 0x01]), response=False)
            print("Write successful!")
        except Exception as e:
            print("Write error: " + str(type(e).__name__) + ": " + str(e))
        
        # Also try with response=True
        print("\n=== Writing with response=True ===")
        try:
            await client.write_gatt_char(0x004C, bytes([0x3C, 0x00, 0x00, 0x01]), response=True)
            print("Write with response successful!")
        except Exception as e:
            print("Write error: " + str(type(e).__name__) + ": " + str(e))

asyncio.run(main())
