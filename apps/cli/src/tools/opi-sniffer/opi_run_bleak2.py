import paramiko
import time
import sys
import io

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')

client = paramiko.SSHClient()
client.set_missing_host_key_policy(paramiko.AutoAddPolicy())
client.connect('192.168.88.20', username='root', password='orangepi', timeout=10)

# First disconnect via bluetoothctl to free the connection
print("=== Disconnecting bluetoothctl ===")
stdin, stdout, stderr = client.exec_command('bluetoothctl disconnect FC:E3:27:DF:34:61 2>&1')
time.sleep(5)
print(stdout.read().decode('utf-8', errors='replace'))

# Write script directly
script = '''import asyncio
from bleak import BleakClient

MAC = "FC:E3:27:DF:34:61"

async def main():
    print("Connecting to " + MAC + "...")
    async with BleakClient(MAC) as client:
        print("Connected: " + str(client.is_connected))
        
        # List all characteristics
        print("\\n=== Services ===")
        services = client.services
        for service in services:
            print("Service: " + service.uuid)
            for char in service.characteristics:
                print("  Char: " + char.uuid + " handle=" + str(char.handle) + " props=" + str(char.properties))
        
        # Try to write to handle 0x004C
        print("\\n=== Writing to handle 0x004C ===")
        try:
            await client.write_gatt_char(0x004C, bytes([0x3C, 0x00, 0x00, 0x01]), response=False)
            print("Write successful!")
        except Exception as e:
            print("Write error: " + str(type(e).__name__) + ": " + str(e))
        
        # Also try with response=True
        print("\\n=== Writing with response=True ===")
        try:
            await client.write_gatt_char(0x004C, bytes([0x3C, 0x00, 0x00, 0x01]), response=True)
            print("Write with response successful!")
        except Exception as e:
            print("Write error: " + str(type(e).__name__) + ": " + str(e))

asyncio.run(main())
'''

stdin, stdout, stderr = client.exec_command(f'cat > /tmp/bleak_test.py << "EOF"\n{script}\nEOF\necho "Written"')
print(stdout.read().decode('utf-8', errors='replace'))

print("\n=== Running bleak script ===")
stdin, stdout, stderr = client.exec_command('python3 /tmp/bleak_test.py 2>&1')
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
