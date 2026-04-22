import asyncio
from bleak import BleakScanner

async def main():
    print("Scanning for 10 seconds...")
    devices = await BleakScanner.discover(timeout=10)
    for dev in devices:
        print(f"  {dev.address} | {dev.name}")
    print(f"\nFound {len(devices)} devices")

asyncio.run(main())
