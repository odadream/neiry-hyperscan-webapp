#!/usr/bin/env python3
"""
bleak-discover.py — Discover all BLE services/characteristics via bleak
"""
import asyncio
from bleak import BleakClient

HEADBAND_MAC = "C0:33:3E:E4:E5:1C"  # S/N 821654

async def main():
    print("=" * 60)
    print("  bleak BLE Discovery")
    print("=" * 60)
    print(f"  Device: {HEADBAND_MAC}")
    print("")

    async with BleakClient(HEADBAND_MAC) as client:
        print(f"[OK] Connected: {client.is_connected}")
        print(f"[OK] MTU: {client.mtu_size}")
        print("")

        services = await client.get_services()
        print(f"[OK] Services: {len(services.services)}")
        print("")

        for service in services:
            print(f"Service: {service.uuid}")
            print(f"  Handle: 0x{service.handle:04X}")
            for char in service.characteristics:
                props = ",".join(char.properties)
                print(f"  Char: {char.uuid}")
                print(f"    Handle: 0x{char.handle:04X}")
                print(f"    Properties: {props}")
                if char.descriptors:
                    for desc in char.descriptors:
                        print(f"    Desc: {desc.uuid} (handle: 0x{desc.handle:04X})")
            print("")

        # Check if handle 0x004C exists in any characteristic
        print("=" * 60)
        print("  Searching for handle 0x004C...")
        found = False
        for service in services:
            for char in service.characteristics:
                if char.handle == 0x004C:
                    print(f"  FOUND: {char.uuid} at handle 0x004C")
                    found = True
                if char.handle <= 0x0050 and char.handle >= 0x0030:
                    print(f"  Nearby: {char.uuid} at handle 0x{char.handle:04X}")
        if not found:
            print("  Handle 0x004C NOT found in discovered characteristics")

if __name__ == "__main__":
    asyncio.run(main())
