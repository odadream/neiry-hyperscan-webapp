#!/usr/bin/env python3
"""Test setting amplitude before StartFPG."""
import asyncio
from bleak import BleakClient

DEVICE_MAC = "FC:E3:27:DF:34:61"
COMMAND_UUID = "7e400003-b534-f393-68a9-e50e24dcca95"

# Parameter codes from SDK
PARAM_RED_AMPLITUDE = 29  # 0x1D
PARAM_IR_AMPLITUDE = 28   # 0x1C

async def send_cmd(client, data, desc):
    print(f"  -> {desc}: {data.hex()}")
    try:
        await client.write_gatt_char(COMMAND_UUID, data, response=False)
        print("     Sent (no response)")
        return True
    except Exception as e:
        print(f"     Error: {e}")
        return False

async def main():
    print("Testing with amplitude setup...")
    print("WATCH THE LED!")
    print("="*70)
    
    async with BleakClient(DEVICE_MAC) as client:
        print("Connected!")
        
        # Test 1: Set RedAmplitude = 100% (7), then StartFPG
        print("\n--- Test 1: Set amplitude then StartFPG ---")
        await send_cmd(client, bytes([PARAM_RED_AMPLITUDE, 7]), "Set RedAmplitude=100%")
        await asyncio.sleep(1)
        await send_cmd(client, bytes([PARAM_IR_AMPLITUDE, 7]), "Set IrAmplitude=100%")
        await asyncio.sleep(1)
        await send_cmd(client, bytes([0x16]), "StartFPG")
        print("WATCH LED - should be ON!")
        await asyncio.sleep(5)
        
        # Stop
        await send_cmd(client, bytes([0x17]), "StopFPG")
        await asyncio.sleep(2)
        
        # Test 2: Try different parameter format [0xFF, param, value]
        print("\n--- Test 2: Alternative parameter format ---")
        await send_cmd(client, bytes([0xFF, PARAM_RED_AMPLITUDE, 7]), "Alt: Set RedAmplitude")
        await asyncio.sleep(1)
        await send_cmd(client, bytes([0x16]), "StartFPG")
        print("WATCH LED - should be ON!")
        await asyncio.sleep(5)
        
        await send_cmd(client, bytes([0x17]), "StopFPG")
        await asyncio.sleep(2)
        
        # Test 3: Try [0x80 | param, value]
        print("\n--- Test 3: Another parameter format ---")
        await send_cmd(client, bytes([0x80 | PARAM_RED_AMPLITUDE, 7]), "Set RedAmplitude (0x9D)")
        await asyncio.sleep(1)
        await send_cmd(client, bytes([0x16]), "StartFPG")
        print("WATCH LED - should be ON!")
        await asyncio.sleep(5)
        
        await send_cmd(client, bytes([0x17]), "StopFPG")
        await asyncio.sleep(2)
        
        # Test 4: Try [param, value, 0x00]
        print("\n--- Test 4: Parameter with padding ---")
        await send_cmd(client, bytes([PARAM_RED_AMPLITUDE, 7, 0x00]), "Set RedAmplitude + pad")
        await asyncio.sleep(1)
        await send_cmd(client, bytes([0x16]), "StartFPG")
        print("WATCH LED - should be ON!")
        await asyncio.sleep(5)
        
        await send_cmd(client, bytes([0x17]), "StopFPG")
        await asyncio.sleep(1)
    
    print("\nDisconnected.")

if __name__ == "__main__":
    asyncio.run(main())
