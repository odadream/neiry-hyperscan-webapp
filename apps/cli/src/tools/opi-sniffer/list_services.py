#!/usr/bin/env python3
import asyncio
from bleak import BleakClient

async def main():
    async with BleakClient("FC:E3:27:DF:34:61") as client:
        print("Connected")
        for service in client.services:
            print(f"Service: {service.uuid}")
            for char in service.characteristics:
                print(f"  Char: {char.uuid} handle=0x{char.handle:04X} props={char.properties}")

asyncio.run(main())
