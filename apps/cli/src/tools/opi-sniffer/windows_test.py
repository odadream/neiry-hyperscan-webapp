"""Test commands on Windows with local bleak."""
import asyncio
from bleak import BleakClient

DEVICE_MAC = "FC:E3:27:DF:34:61"  # Headband 822058
COMMAND_UUID = "7e400003-b534-f393-68a9-e50e24dcca95"
STATUS_UUID = "7e400002-b534-f393-68a9-e50e24dcca95"

async def main():
    print("Connecting to headband on Windows...")
    print(f"Device: {DEVICE_MAC}")
    
    async with BleakClient(DEVICE_MAC) as client:
        print(f"Connected!")
        print(f"Services:")
        for service in client.services:
            print(f"  {service.uuid}")
            for char in service.characteristics:
                print(f"    {char.uuid} handle=0x{char.handle:04X} props={char.properties}")
        
        # Try reading status
        print("\nReading status...")
        try:
            data = await client.read_gatt_char(STATUS_UUID)
            print(f"Status: {data.hex()} = {list(data)}")
        except Exception as e:
            print(f"Read error: {e}")
        
        # Try commands
        print("\nSending StopSignal (0x01)...")
        await client.write_gatt_char(COMMAND_UUID, bytes([0x01]), response=False)
        await asyncio.sleep(2)
        
        print("Sending StartSignal (0x00)...")
        await client.write_gatt_char(COMMAND_UUID, bytes([0x00]), response=False)
        await asyncio.sleep(3)
        
        print("Sending StopSignal (0x01)...")
        await client.write_gatt_char(COMMAND_UUID, bytes([0x01]), response=False)
        await asyncio.sleep(2)
        
        print("Sending StartFPG (0x16)...")
        print("WATCH LED!")
        await client.write_gatt_char(COMMAND_UUID, bytes([0x16]), response=False)
        await asyncio.sleep(5)
        
        print("Sending StopFPG (0x17)...")
        await client.write_gatt_char(COMMAND_UUID, bytes([0x17]), response=False)
        await asyncio.sleep(2)
    
    print("\nDisconnected.")

if __name__ == "__main__":
    asyncio.run(main())
