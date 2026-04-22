#!/usr/bin/env python3
"""Explore all GATT services and characteristics."""
import asyncio
from bleak import BleakClient

DEVICE_MAC = "FC:E3:27:DF:34:61"

async def main():
    print("Connecting to headband...")
    
    async with BleakClient(DEVICE_MAC) as client:
        print(f"Connected!")
        print(f"\nServices:")
        
        for service in client.services:
            print(f"\n  Service: {service.uuid}")
            print(f"    Handle: 0x{service.handle:04X}")
            
            for char in service.characteristics:
                props = ','.join(char.properties)
                print(f"    Char: {char.uuid}")
                print(f"      Handle: 0x{char.handle:04X}")
                print(f"      Properties: {props}")
                
                # Try to read if readable
                if 'read' in char.properties:
                    try:
                        data = await client.read_gatt_char(char)
                        print(f"      Value: {data.hex()}")
                    except Exception as e:
                        print(f"      Read error: {e}")
                
                # List descriptors
                for desc in char.descriptors:
                    print(f"      Descriptor: {desc.uuid} @ 0x{desc.handle:04X}")
    
    print("\nDisconnected.")

if __name__ == "__main__":
    asyncio.run(main())
