#!/usr/bin/env python3
"""Test different command formats to find the correct one."""
import asyncio
from bleak import BleakClient

DEVICE_MAC = "FC:E3:27:DF:34:61"
COMMAND_UUID = "7e400003-b534-f393-68a9-e50e24dcca95"

# Different formats to try
formats = [
    # Format 1: Just command byte (like NSS2)
    ("Single byte: StartSignal", bytes([0x00])),
    ("Single byte: StopSignal", bytes([0x01])),
    ("Single byte: StartFPG", bytes([0x16])),
    ("Single byte: StopFPG", bytes([0x17])),
    
    # Format 2: With prefix 0xAA (common in BLE protocols)
    ("Prefix 0xAA: StartSignal", bytes([0xAA, 0x00])),
    ("Prefix 0xAA: StopSignal", bytes([0xAA, 0x01])),
    ("Prefix 0xAA: StartFPG", bytes([0xAA, 0x16])),
    
    # Format 3: With prefix 0x55
    ("Prefix 0x55: StartSignal", bytes([0x55, 0x00])),
    ("Prefix 0x55: StartFPG", bytes([0x55, 0x16])),
    
    # Format 4: With length prefix
    ("Length+StartSignal", bytes([0x01, 0x00])),
    ("Length+StartFPG", bytes([0x01, 0x16])),
    
    # Format 5: With CRC/simple checksum
    ("StartSignal+crc", bytes([0x00, 0x00])),
    ("StartFPG+crc", bytes([0x16, 0x16])),
    
    # Format 6: Magic + command
    ("Magic 0xA5: StartSignal", bytes([0xA5, 0x00])),
    ("Magic 0xA5: StartFPG", bytes([0xA5, 0x16])),
    
    # Format 7: Command + 0x00 padding (like NSS2 signal command)
    ("StartSignal+padding", bytes([0x00, 0x00, 0x00, 0x00, 0x00])),
    ("StartFPG+padding", bytes([0x16, 0x00, 0x00, 0x00, 0x00])),
    
    # Format 8: Try the exact NSS2 signal format [2,0,0,0,0] -> StartSignal=0
    ("NSS2-like signal", bytes([0x00, 0x00, 0x00, 0x00, 0x00])),
    
    # Format 9: Try resist format [3,48,145,145,145,1,1,0] -> StartResist=2
    ("NSS2-like resist", bytes([0x02, 48, 145, 145, 145, 1, 1, 0])),
]

async def main():
    print("Testing different command formats...")
    print("="*70)
    
    async with BleakClient(DEVICE_MAC) as client:
        print(f"Connected to {DEVICE_MAC}")
        
        for name, data in formats:
            print(f"\n{name}")
            print(f"  Data: {data.hex()}")
            try:
                await client.write_gatt_char(COMMAND_UUID, data, response=True)
                print(f"  Result: SUCCESS!")
                print(f"  *** WATCH LED - did it change? ***")
                await asyncio.sleep(3)
            except Exception as e:
                print(f"  Result: {e}")
            
            # Small delay between tests
            await asyncio.sleep(1)
    
    print("\n" + "="*70)
    print("Test complete.")

if __name__ == "__main__":
    asyncio.run(main())
