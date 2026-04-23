import paramiko
import time
import sys
import io

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')

client = paramiko.SSHClient()
client.set_missing_host_key_policy(paramiko.AutoAddPolicy())
client.connect('192.168.88.20', username='root', password='orangepi', timeout=10)

# Use bluetoothctl for scanning (more reliable for BLE)
print("=== Starting bluetoothctl scan (10 seconds) ===")
stdin, stdout, stderr = client.exec_command('bluetoothctl << EOF\nscan on\nEOF\n')

# Wait for scan results
print("Waiting 10 seconds for scan...")
time.sleep(10)

# Check devices
print("\n=== Checking discovered devices ===")
stdin, stdout, stderr = client.exec_command('bluetoothctl devices')
output = stdout.read().decode('utf-8', errors='replace')
print(output)

# Filter for our devices
for line in output.split('\n'):
    if any(x in line.lower() for x in ['fc:e3:27', 'c0:33:3e', 'neiry', 'head']):
        print(f"FOUND TARGET: {line}")

# Stop scan
print("\n=== Stopping scan ===")
stdin, stdout, stderr = client.exec_command('bluetoothctl scan off')
print(stdout.read().decode('utf-8', errors='replace'))

client.close()
