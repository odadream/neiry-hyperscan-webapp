#!/usr/bin/env python3
"""Pair with headband and test commands with bonding."""
import asyncio
from bleak import BleakClient

DEVICE_MAC = "FC:E3:27:DF:34:61"
COMMAND_UUID = "7e400003-b534-f393-68a9-e50e24dcca95"

async def main():
    print("Connecting and pairing with headband...")
    
    client = BleakClient(DEVICE_MAC)
    try:
        await client.connect()
        print(f"Connected!")
        
        # Try to pair
        print("Pairing...")
        paired = await client.pair()
        print(f"Paired: {paired}")
        
        # Now test commands
        print("\nTesting commands AFTER pairing...")
        print("WATCH THE LED!")
        
        print("\n[1] StopSignal (0x01)")
        await client.write_gatt_char(COMMAND_UUID, bytes([0x01]), response=False)
        await asyncio.sleep(2)
        
        print("[2] StartSignal (0x00)")
        await client.write_gatt_char(COMMAND_UUID, bytes([0x00]), response=False)
        await asyncio.sleep(3)
        
        print("[3] StopSignal (0x01)")
        await client.write_gatt_char(COMMAND_UUID, bytes([0x01]), response=False)
        await asyncio.sleep(2)
        
        print("[4] StartFPG (0x16) - WATCH LED!")
        await client.write_gatt_char(COMMAND_UUID, bytes([0x16]), response=False)
        await asyncio.sleep(5)
        
        print("[5] StopFPG (0x17) - WATCH LED!")
        await client.write_gatt_char(COMMAND_UUID, bytes([0x17]), response=False)
        await asyncio.sleep(2)
        
        # Unpair
        print("\nUnpairing...")
        await client.unpair()
        
        await client.disconnect()
        print("Disconnected.")
        
    except Exception as e:
        print(f"Error: {e}")
        try:
            await client.disconnect()
        except:
            pass

if __name__ == "__main__":
    asyncio.run(main())
