#!/usr/bin/env python3
"""Test write with and without response."""
import asyncio
from bleak import BleakClient

DEVICE_MAC = "FC:E3:27:DF:34:61"
COMMAND_UUID = "7e400003-b534-f393-68a9-e50e24dcca95"

async def main():
    print("Testing write with response vs without response...")
    print("="*70)
    
    async with BleakClient(DEVICE_MAC) as client:
        print(f"Connected to {DEVICE_MAC}")
        
        # Test 1: Write with response (response=True)
        print("\nTest 1: Write WITH response")
        print("  Data: 0x00 (StartSignal)")
        try:
            await client.write_gatt_char(COMMAND_UUID, bytes([0x00]), response=True)
            print("  Result: SUCCESS")
        except Exception as e:
            print(f"  Result: {e}")
        
        await asyncio.sleep(2)
        
        # Test 2: Write without response (response=False)
        print("\nTest 2: Write WITHOUT response")
        print("  Data: 0x00 (StartSignal)")
        try:
            await client.write_gatt_char(COMMAND_UUID, bytes([0x00]), response=False)
            print("  Result: SUCCESS (fire-and-forget)")
        except Exception as e:
            print(f"  Result: {e}")
        
        await asyncio.sleep(5)
        
        # Test 3: Try StopSignal without response
        print("\nTest 3: StopSignal WITHOUT response")
        print("  Data: 0x01 (StopSignal)")
        try:
            await client.write_gatt_char(COMMAND_UUID, bytes([0x01]), response=False)
            print("  Result: SUCCESS")
        except Exception as e:
            print(f"  Result: {e}")
        
        await asyncio.sleep(2)
        
        # Test 4: Try StartFPG without response
        print("\nTest 4: StartFPG WITHOUT response")
        print("  Data: 0x16 (StartFPG) - WATCH LED!")
        try:
            await client.write_gatt_char(COMMAND_UUID, bytes([0x16]), response=False)
            print("  Result: SUCCESS - Did LED turn ON?")
        except Exception as e:
            print(f"  Result: {e}")
        
        await asyncio.sleep(10)
        
        # Test 5: StopFPG
        print("\nTest 5: StopFPG WITHOUT response")
        print("  Data: 0x17 (StopFPG) - WATCH LED!")
        try:
            await client.write_gatt_char(COMMAND_UUID, bytes([0x17]), response=False)
            print("  Result: SUCCESS - Did LED turn OFF?")
        except Exception as e:
            print(f"  Result: {e}")
        
        await asyncio.sleep(3)
    
    print("\n" + "="*70)
    print("Test complete.")

if __name__ == "__main__":
    asyncio.run(main())
