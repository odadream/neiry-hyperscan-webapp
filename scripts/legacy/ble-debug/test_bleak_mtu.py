import asyncio
from bleak import BleakClient

MAC = "C0:33:3E:E4:E5:1C"

async def main():
    async with BleakClient(MAC) as client:
        print(f"Connected, MTU = {client.mtu_size}")
        services = client.services
        for s in services:
            if s.uuid == "7e400001-b534-f393-68a9-e50e24dcca95":
                for c in s.characteristics:
                    if c.uuid == "7e400004-b534-f393-68a9-e50e24dcca95":
                        print(f"Notify char max_write_len = {c.max_write_without_response_size}")

asyncio.run(main())
