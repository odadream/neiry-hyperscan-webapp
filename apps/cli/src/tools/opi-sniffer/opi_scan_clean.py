import paramiko
import time
import sys
import io

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')

client = paramiko.SSHClient()
client.set_missing_host_key_policy(paramiko.AutoAddPolicy())
client.connect('192.168.88.20', username='root', password='orangepi', timeout=10)

# Clean up any running scans
print("=== Cleaning up ===")
stdin, stdout, stderr = client.exec_command('pkill -f bluetoothctl 2>/dev/null; pkill -f hcitool 2>/dev/null; sleep 1; echo "Cleaned"')
print(stdout.read().decode('utf-8', errors='replace'))

# Reset adapters
print("\n=== Resetting adapters ===")
stdin, stdout, stderr = client.exec_command('hciconfig hci0 down && hciconfig hci0 up && hciconfig hci1 down && hciconfig hci1 up && echo "Reset OK"')
print(stdout.read().decode('utf-8', errors='replace'))

# Wait a bit
print("\n=== Waiting 3 seconds ===")
time.sleep(3)

# Try scan with hci0
print("\n=== Scanning with hcitool lescan on hci0 (8 sec) ===")
stdin, stdout, stderr = client.exec_command('timeout 8 hcitool -i hci0 lescan 2>&1')
time.sleep(10)
output = stdout.read().decode('utf-8', errors='replace')
errors = stderr.read().decode('utf-8', errors='replace')

print("Output:")
print(output)
if errors:
    print("Errors:", errors)

# Check for our devices
for line in output.split('\n'):
    if any(x in line.lower() for x in ['fc:e3:27', 'c0:33:3e', 'neiry', 'head']):
        print(f"FOUND TARGET: {line}")

client.close()
