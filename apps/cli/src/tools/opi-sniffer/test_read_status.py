#!/usr/bin/env python3
"""Read status characteristic to understand device state."""
import asyncio
from bleak import BleakClient

DEVICE_MAC = "FC:E3:27:DF:34:61"
STATUS_UUID = "7e400002-b534-f393-68a9-e50e24dcca95"  # read/notify
COMMAND_UUID = "7e400003-b534-f393-68a9-e50e24dcca95"  # write

async def main():
    print("Reading device status...")
    print("="*70)
    
    async with BleakClient(DEVICE_MAC) as client:
        print("Connected!")
        
        # Read status
        print("\nReading status characteristic...")
        try:
            data = await client.read_gatt_char(STATUS_UUID)
            print(f"Status bytes: {data.hex()}")
            print(f"Status array: {list(data)}")
            if len(data) >= 4:
                print(f"  Byte 0 (status): {data[0]} = 0x{data[0]:02X}")
                print(f"  Byte 1 (error):  {data[1]} = 0x{data[1]:02X}")
                print(f"  Byte 2 (battery): {data[2]}%")
                print(f"  Byte 3 (fw ver): {data[3]}")
        except Exception as e:
            print(f"Read error: {e}")
        
        # Try to subscribe to notifications
        print("\nSubscribing to status notifications...")
        def status_handler(sender, data):
            print(f"  Notification from {sender}: {data.hex()} = {list(data)}")
        
        try:
            await client.start_notify(STATUS_UUID, status_handler)
            print("Subscribed!")
            
            # Send StartSignal and watch for status change
            print("\nSending StartSignal (0x00)...")
            await client.write_gatt_char(COMMAND_UUID, bytes([0x00]), response=False)
            await asyncio.sleep(3)
            
            print("\nSending StopSignal (0x01)...")
            await client.write_gatt_char(COMMAND_UUID, bytes([0x01]), response=False)
            await asyncio.sleep(2)
            
            print("\nSending StartFPG (0x16)...")
            await client.write_gatt_char(COMMAND_UUID, bytes([0x16]), response=False)
            await asyncio.sleep(5)
            
            print("\nSending StopFPG (0x17)...")
            await client.write_gatt_char(COMMAND_UUID, bytes([0x17]), response=False)
            await asyncio.sleep(2)
            
            await client.stop_notify(STATUS_UUID)
        except Exception as e:
            print(f"Notification error: {e}")
    
    print("\nDisconnected.")

if __name__ == "__main__":
    asyncio.run(main())
