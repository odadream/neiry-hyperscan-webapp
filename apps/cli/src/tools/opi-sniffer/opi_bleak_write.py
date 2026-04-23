import paramiko
import time
import sys
import io

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')

MAC = "FC:E3:27:DF:34:61"

client = paramiko.SSHClient()
client.set_missing_host_key_policy(paramiko.AutoAddPolicy())
client.connect('192.168.88.20', username='root', password='orangepi', timeout=10)

# Check if bleak is installed
print("=== Checking bleak ===")
stdin, stdout, stderr = client.exec_command('python3 -c "import bleak; print(bleak.__version__)" 2>&1')
print(stdout.read().decode('utf-8', errors='replace'))

# Try using bleak to write to handle 0x004C
py_script = f'''
import asyncio
from bleak import BleakClient

async def main():
    async with BleakClient("{MAC}") as client:
        print(f"Connected: {{client.is_connected}}")
        
        # Try to write to handle 0x004C using write_gatt_char with handle
        # bleak may support this on Linux via D-Bus
        try:
            # Method 1: Try writing by handle (undocumented but may work)
            await client.write_gatt_char(0x004C, bytes([0x3C, 0x00, 0x00, 0x01]), response=False)
            print("Write successful!")
        except Exception as e:
            print(f"Write error: {{e}}")
        
        # List services to see what's available
        services = await client.get_services()
        for service in services:
            for char in service.characteristics:
                print(f"Char: {{char.uuid}} handle={{char.handle}}")

asyncio.run(main())
'''

print("\n=== Trying bleak write ===")
stdin, stdout, stderr = client.exec_command(f'python3 -c "{py_script}" 2>&1')
time.sleep(15)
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
