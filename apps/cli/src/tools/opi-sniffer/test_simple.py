#!/usr/bin/env python3
"""Simple test - just try StartFPG command and watch LED."""
import asyncio
from bleak import BleakClient

DEVICE_MAC = "FC:E3:27:DF:34:61"
COMMAND_UUID = "7e400003-b534-f393-68a9-e50e24dcca95"  # write characteristic

async def main():
    print("Connecting to headband...")
    async with BleakClient(DEVICE_MAC) as client:
        print(f"Connected!")
        
        # Try StartFPG (command 22 = 0x16)
        print("\nSending StartFPG command (0x16)...")
        print("WATCH THE LED - it should turn ON!")
        try:
            await client.write_gatt_char(COMMAND_UUID, bytes([0x16]), response=True)
            print("Command sent successfully!")
        except Exception as e:
            print(f"Error: {e}")
            return
        
        # Wait and observe
        print("\nLED should be ON now. Waiting 10 seconds...")
        await asyncio.sleep(10)
        
        # Try StopFPG (command 23 = 0x17)
        print("\nSending StopFPG command (0x17)...")
        print("WATCH THE LED - it should turn OFF!")
        try:
            await client.write_gatt_char(COMMAND_UUID, bytes([0x17]), response=True)
            print("Command sent successfully!")
        except Exception as e:
            print(f"Error: {e}")
        
        print("\nWaiting 5 seconds...")
        await asyncio.sleep(5)
        
    print("Disconnected.")

if __name__ == "__main__":
    asyncio.run(main())
