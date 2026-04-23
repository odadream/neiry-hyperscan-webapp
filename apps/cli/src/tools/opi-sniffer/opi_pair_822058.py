import paramiko
import time
import sys

client = paramiko.SSHClient()
client.set_missing_host_key_policy(paramiko.AutoAddPolicy())
client.connect('192.168.88.20', username='root', password='orangepi', timeout=10)

# Scan for Headband 822058
print("=== Scanning for Headband 822058 (FC:E3:27:DF:34:61) ===")
stdin, stdout, stderr = client.exec_command('timeout 8 hcitool lescan 2>&1')
time.sleep(9)
output = stdout.read().decode()

found = False
for line in output.split('\n'):
    if 'fc:e3:27' in line.lower():
        print(f"FOUND: {line}")
        found = True

if not found:
    print("Not found in scan output:")
    print(output)

# Try to pair
print("\n=== Pairing with FC:E3:27:DF:34:61 ===")
stdin, stdout, stderr = client.exec_command('bluetoothctl << EOF\nscan on\nwait 5\npair FC:E3:27:DF:34:61\ntrust FC:E3:27:DF:34:61\nconnect FC:E3:27:DF:34:61\nquit\nEOF\n')
time.sleep(15)
output = stdout.read().decode()
errors = stderr.read().decode()
print("OUTPUT:")
print(output)
if errors:
    print("ERRORS:", errors)

# Check connection status
print("\n=== Connection status ===")
stdin, stdout, stderr = client.exec_command('bluetoothctl info FC:E3:27:DF:34:61 2>&1')
print(stdout.read().decode())

client.close()
