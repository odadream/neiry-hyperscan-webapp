import paramiko
import time
import sys
import io

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')

client = paramiko.SSHClient()
client.set_missing_host_key_policy(paramiko.AutoAddPolicy())
client.connect('192.168.88.20', username='root', password='orangepi', timeout=10)

# Clean up
print("=== Cleaning up ===")
client.exec_command('pkill -f bluetoothctl 2>/dev/null; pkill -f hcitool 2>/dev/null; sleep 1')
time.sleep(2)

# Reset hci1 only
print("=== Resetting hci1 (UART) ===")
stdin, stdout, stderr = client.exec_command('hciconfig hci1 down && hciconfig hci1 up && echo "OK"')
print(stdout.read().decode('utf-8', errors='replace'))

# Check hci1 status
print("\n=== hci1 status ===")
stdin, stdout, stderr = client.exec_command('hciconfig hci1')
print(stdout.read().decode('utf-8', errors='replace'))

# Scan with hci1
print("\n=== Scanning with hci1 (10 sec) ===")
stdin, stdout, stderr = client.exec_command('timeout 10 hcitool -i hci1 lescan 2>&1')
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

client.close()
