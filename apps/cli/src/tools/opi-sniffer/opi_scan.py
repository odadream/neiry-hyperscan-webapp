import paramiko
import time
import sys

client = paramiko.SSHClient()
client.set_missing_host_key_policy(paramiko.AutoAddPolicy())
client.connect('192.168.88.20', username='root', password='orangepi', timeout=10)

# Run hcitool lescan in background, then grep for headband
print("=== Scanning for Headband (5 seconds) ===")
stdin, stdout, stderr = client.exec_command('timeout 6 hcitool lescan 2>&1')
time.sleep(6)
output = stdout.read().decode()
errors = stderr.read().decode()

# Filter for our devices
lines = output.split('\n')
for line in lines:
    if any(x in line.lower() for x in ['c0:33:3e', 'fc:e3:27', 'neiry', 'head']):
        print(f"FOUND: {line}")

if errors:
    print(f"ERRORS: {errors}")

# Also check if already paired
print("\n=== Checking paired devices ===")
stdin, stdout, stderr = client.exec_command('bluetoothctl devices 2>&1')
print(stdout.read().decode())

client.close()
