import paramiko
import time
import sys
import io

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')

MAC = "FC:E3:27:DF:34:61"

client = paramiko.SSHClient()
client.set_missing_host_key_policy(paramiko.AutoAddPolicy())
client.connect('192.168.88.20', username='root', password='orangepi', timeout=10)

# First disconnect via bluetoothctl to free the connection
print("=== Disconnecting bluetoothctl ===")
stdin, stdout, stderr = client.exec_command(f'bluetoothctl disconnect {MAC} 2>&1')
time.sleep(5)
print(stdout.read().decode('utf-8', errors='replace'))

# Use bleak to connect and write
py_script = f'''
import asyncio
from bleak import BleakClient

async def main():
    print("Connecting to {MAC}...")
    async with BleakClient("{MAC}") as client:
        print(f"Connected: {{client.is_connected}}")
        
        # List all characteristics
        print("\\n=== Services ===")
        services = await client.get_services()
        for service in services:
            print(f"Service: {{service.uuid}}")
            for char in service.characteristics:
                print(f"  Char: {{char.uuid}} handle={{char.handle}} props={{char.properties}}")
        
        # Try to write to handle 0x004C
        print("\\n=== Writing to handle 0x004C ===")
        try:
            # bleak on Linux uses D-Bus, may support raw handle writes
            await client.write_gatt_char(0x004C, bytes([0x3C, 0x00, 0x00, 0x01]), response=False)
            print("Write successful!")
        except Exception as e:
            print(f"Write error: {{type(e).__name__}}: {{e}}")
        
        # Also try with response=True
        print("\\n=== Writing with response=True ===")
        try:
            await client.write_gatt_char(0x004C, bytes([0x3C, 0x00, 0x00, 0x01]), response=True)
            print("Write with response successful!")
        except Exception as e:
            print(f"Write error: {{type(e).__name__}}: {{e}}")

asyncio.run(main())
'''

print("\n=== Running bleak test ===")
stdin, stdout, stderr = client.exec_command(f'python3 -c "{py_script}" 2>&1')
time.sleep(20)
output = stdout.read().decode('utf-8', errors='replace')
errors = stderr.read().decode('utf-8', errors='replace')

print("Output:")
for line in output.split('\n'):
    print(line)
    if any(x in line.lower() for x in ['004c', 'error', 'success', 'write', 'handle']):
        print(f">>> {line}")

if errors:
    print("Errors:", errors)

client.close()
