import paramiko
import time
import sys
import io

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')

client = paramiko.SSHClient()
client.set_missing_host_key_policy(paramiko.AutoAddPolicy())
client.connect('192.168.88.20', username='root', password='orangepi', timeout=10)

# Scan using hci0 (USB adapter)
print("=== Scanning with hci0 (8 seconds) ===")
stdin, stdout, stderr = client.exec_command('timeout 8 hcitool -i hci0 lescan 2>&1')
time.sleep(10)
output = stdout.read().decode('utf-8', errors='replace')
errors = stderr.read().decode('utf-8', errors='replace')

found = False
for line in output.split('\n'):
    if any(x in line.lower() for x in ['fc:e3:27', 'c0:33:3e', 'neiry', 'head']):
        print(f"FOUND: {line}")
        found = True

if not found:
    print("No target devices found. Full output:")
    print(output)

if errors:
    print(f"\nErrors: {errors}")

client.close()
