#!/usr/bin/env python3
"""Test various packet formats for neurosdk2 commands."""
import asyncio
from bleak import BleakClient

DEVICE_MAC = "FC:E3:27:DF:34:61"
COMMAND_UUID = "7e400003-b534-f393-68a9-e50e24dcca95"

async def test_format(client, name, data, wait=3):
    print(f"\n--- {name} ---")
    print(f"Data: {data.hex()}")
    try:
        await client.write_gatt_char(COMMAND_UUID, data, response=False)
        print("Sent successfully")
    except Exception as e:
        print(f"Error: {e}")
    print(f"WATCH LED! Waiting {wait}s...")
    await asyncio.sleep(wait)

async def main():
    print("Testing various command packet formats...")
    print("WATCH THE LED ON THE HEADBAND!")
    print("="*70)
    
    async with BleakClient(DEVICE_MAC) as client:
        print("Connected!")
        
        # Format 1: Single byte (what we've tried)
        await test_format(client, "Single byte: Stop (0x01)", bytes([0x01]), 2)
        
        # Format 2: [length, command] 
        await test_format(client, "Length+Cmd: StartSignal", bytes([0x01, 0x00]), 3)
        await test_format(client, "Length+Cmd: Stop", bytes([0x01, 0x01]), 2)
        
        # Format 3: [type, command] - type=0 for command?
        await test_format(client, "Type+Cmd: StartSignal", bytes([0x00, 0x00]), 3)
        await test_format(client, "Type+Cmd: Stop", bytes([0x00, 0x01]), 2)
        
        # Format 4: [type=1, param_code, value] for parameters
        await test_format(client, "Type+Param: RedAmplitude=7", bytes([0x01, 29, 7]), 2)
        await test_format(client, "Type+Param: IrAmplitude=7", bytes([0x01, 28, 7]), 2)
        
        # Format 5: [0xAA, command] - common magic byte
        await test_format(client, "Magic 0xAA: StartSignal", bytes([0xAA, 0x00]), 3)
        await test_format(client, "Magic 0xAA: Stop", bytes([0xAA, 0x01]), 2)
        
        # Format 6: [0x55, command] - another magic byte
        await test_format(client, "Magic 0x55: StartSignal", bytes([0x55, 0x00]), 3)
        
        # Format 7: [command, 0x00] with padding
        await test_format(client, "Cmd+Pad: StartSignal", bytes([0x00, 0x00]), 3)
        await test_format(client, "Cmd+Pad: Stop", bytes([0x01, 0x00]), 2)
        
        # Format 8: Try [0x02, 0x00, 0x00, 0x00, 0x00] (NSS2 signal format)
        await test_format(client, "NSS2 format: Signal", bytes([0x02, 0x00, 0x00, 0x00, 0x00]), 3)
        await test_format(client, "NSS2 format: Stop", bytes([0x01]), 2)
        
        # Format 9: Try StartFPG in various formats
        await test_format(client, "StartFPG single byte", bytes([0x16]), 5)
        await test_format(client, "StartFPG [0x00, 0x16]", bytes([0x00, 0x16]), 5)
        await test_format(client, "StartFPG [0x01, 0x16]", bytes([0x01, 0x16]), 5)
        
        # Format 10: Maybe commands are offset?
        # If StartSignal=0 in enum, maybe it's 0x00 + offset?
        await test_format(client, "Offset test: 0x10", bytes([0x10]), 3)
        await test_format(client, "Offset test: 0x20", bytes([0x20]), 3)
        await test_format(client, "Offset test: 0x30", bytes([0x30]), 3)
        
        # Final stop
        print("\n--- Final Stop ---")
        await client.write_gatt_char(COMMAND_UUID, bytes([0x01]), response=False)
        await asyncio.sleep(1)
    
    print("\nDisconnected.")

if __name__ == "__main__":
    asyncio.run(main())
