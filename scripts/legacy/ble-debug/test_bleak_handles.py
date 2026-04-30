import asyncio
from bleak import BleakClient

MAC = "C0:33:3E:E4:E5:1C"

async def main():
    async with BleakClient(MAC) as client:
        print("Connected")
        services = client.services
        for s in services:
            if s.uuid == "7e400001-b534-f393-68a9-e50e24dcca95":
                print(f"Service {s.uuid}")
                for c in s.characteristics:
                    print(f"  Char {c.uuid} handle={c.handle} props={c.properties}")
                    for d in c.descriptors:
                        print(f"    Desc {d.uuid} handle={d.handle}")

asyncio.run(main())
