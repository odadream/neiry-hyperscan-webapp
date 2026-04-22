#!/usr/bin/env python3
"""Reboot device via Nordic Buttonless DFU characteristic."""
import asyncio
from bleak import BleakClient

DEVICE_MAC = "FC:E3:27:DF:34:61"
DFU_CHAR = "8ec90003-f315-4f60-9fb8-838830daea50"

async def main():
    print("Connecting to headband...")
    
    async with BleakClient(DEVICE_MAC) as client:
        print("Connected!")
        
        print("\nSending DFU reboot command (0x01)...")
        print("Device will reboot into bootloader mode.")
        try:
            await client.write_gatt_char(DFU_CHAR, bytes([0x01]), response=False)
            print("Command sent!")
        except Exception as e:
            print(f"Error: {e}")
    
    print("\nDisconnected. Device should be rebooting...")
    print("Wait 5-10 seconds, then device will be back in normal mode.")

if __name__ == "__main__":
    asyncio.run(main())
