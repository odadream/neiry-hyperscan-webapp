import paramiko
import time
import sys
import io

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')

client = paramiko.SSHClient()
client.set_missing_host_key_policy(paramiko.AutoAddPolicy())
client.connect('192.168.88.20', username='root', password='orangepi', timeout=10)

# Use btmgmt for scanning (lower level)
print("=== btmgmt find ===")
stdin, stdout, stderr = client.exec_command('timeout 10 btmgmt find 2>&1')
time.sleep(12)
output = stdout.read().decode('utf-8', errors='replace')
errors = stderr.read().decode('utf-8', errors='replace')

print("Output:")
for line in output.split('\n'):
    print(line)
    if any(x in line.lower() for x in ['fc:e3:27', 'c0:33:3e', 'neiry', 'head']):
        print(f">>> FOUND TARGET: {line}")

if errors:
    print("Errors:", errors)

# Also try with bluetoothctl properly
print("\n=== bluetoothctl scan ===")
# First ensure no scan is running
client.exec_command('bluetoothctl scan off 2>/dev/null')
time.sleep(1)

# Start scan and wait
stdin, stdout, stderr = client.exec_command('(echo "scan on"; sleep 10; echo "devices"; echo "scan off"; echo "quit") | bluetoothctl 2>&1')
time.sleep(12)
output = stdout.read().decode('utf-8', errors='replace')

print("Output:")
for line in output.split('\n'):
    if any(x in line.lower() for x in ['fc:e3:27', 'c0:33:3e', 'neiry', 'head', 'device ']):
        print(f">>> {line}")
    elif 'new' in line.lower() or 'found' in line.lower():
        print(f"--- {line}")

client.close()
