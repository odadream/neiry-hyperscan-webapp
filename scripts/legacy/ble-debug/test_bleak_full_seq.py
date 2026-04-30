import asyncio
from bleak import BleakClient

MAC = "C0:33:3E:E4:E5:1C"
WRITE_UUID = "7e400003-b534-f393-68a9-e50e24dcca95"
NOTIFY_UUID = "7e400004-b534-f393-68a9-e50e24dcca95"

SETTINGS = bytes([0x08, 0x01, 0x03, 0x01, 0x03, 0x01, 0x03, 0x01, 0x03, 0x01, 0x01, 0x01, 0x01, 0x01])

def notification_handler(sender, data):
    print(f"Notify: len={len(data)} seq={int.from_bytes(data[:4],'little')>>3}")

async def main():
    async with BleakClient(MAC) as client:
        print("Connected")
        await client.start_notify(NOTIFY_UUID, notification_handler)

        # Full startup sequence like firmware does
        print("Sending power-down (0x01)...")
        await client.write_gatt_char(WRITE_UUID, b'\x01', response=True)
        await asyncio.sleep(1.2)

        print("Sending go-idle (0x02)...")
        await client.write_gatt_char(WRITE_UUID, b'\x02', response=True)
        await asyncio.sleep(0.05)

        print("Sending settings...")
        await client.write_gatt_char(WRITE_UUID, SETTINGS, response=True)
        await asyncio.sleep(0.05)

        print("Sending start-signal (0x03)...")
        await client.write_gatt_char(WRITE_UUID, b'\x03', response=True)

        print("Listening for 8 seconds...")
        await asyncio.sleep(8)
        await client.stop_notify(NOTIFY_UUID)
        print("Done")

asyncio.run(main())
