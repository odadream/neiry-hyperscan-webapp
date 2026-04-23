import paramiko
import time
import sys
import io

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')

client = paramiko.SSHClient()
client.set_missing_host_key_policy(paramiko.AutoAddPolicy())
client.connect('192.168.88.20', username='root', password='orangepi', timeout=10)

# Start scan in background using nohup
print("=== Starting background scan ===")
stdin, stdout, stderr = client.exec_command('nohup bluetoothctl scan on > /tmp/bt_scan.log 2>&1 &')
print("Scan started in background")

# Wait for devices to appear
print("Waiting 12 seconds...")
time.sleep(12)

# Check discovered devices
print("\n=== Devices found ===")
stdin, stdout, stderr = client.exec_command('bluetoothctl devices')
output = stdout.read().decode('utf-8', errors='replace')
print(output)

# Also check log
print("\n=== Scan log ===")
stdin, stdout, stderr = client.exec_command('cat /tmp/bt_scan.log 2>&1 | tail -20')
print(stdout.read().decode('utf-8', errors='replace'))

# Stop scan
print("\n=== Stopping scan ===")
stdin, stdout, stderr = client.exec_command('pkill -f "bluetoothctl scan on" 2>/dev/null; bluetoothctl scan off 2>&1')
print(stdout.read().decode('utf-8', errors='replace'))

client.close()
