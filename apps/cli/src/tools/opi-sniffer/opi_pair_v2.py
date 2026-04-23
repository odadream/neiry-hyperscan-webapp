import paramiko
import time
import sys
import io

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')

MAC = "FC:E3:27:DF:34:61"

client = paramiko.SSHClient()
client.set_missing_host_key_policy(paramiko.AutoAddPolicy())
client.connect('192.168.88.20', username='root', password='orangepi', timeout=10)

# Remove if already known
print(f"=== Removing {MAC} if exists ===")
stdin, stdout, stderr = client.exec_command(f'bluetoothctl remove {MAC} 2>&1')
print(stdout.read().decode('utf-8', errors='replace'))
time.sleep(1)

# Scan to discover
print("\n=== Starting scan ===")
stdin, stdout, stderr = client.exec_command('bluetoothctl scan on &')
time.sleep(3)

# Pair
print(f"\n=== Pairing {MAC} ===")
stdin, stdout, stderr = client.exec_command(f'bluetoothctl pair {MAC} 2>&1')
time.sleep(10)
pair_output = stdout.read().decode('utf-8', errors='replace')
print(pair_output)

# Trust
print(f"\n=== Trusting {MAC} ===")
stdin, stdout, stderr = client.exec_command(f'bluetoothctl trust {MAC} 2>&1')
print(stdout.read().decode('utf-8', errors='replace'))

# Connect
print(f"\n=== Connecting {MAC} ===")
stdin, stdout, stderr = client.exec_command(f'bluetoothctl connect {MAC} 2>&1')
time.sleep(10)
connect_output = stdout.read().decode('utf-8', errors='replace')
print(connect_output)

# Stop scan
print("\n=== Stopping scan ===")
client.exec_command('bluetoothctl scan off 2>&1')

# Final status
print(f"\n=== Final status ===")
stdin, stdout, stderr = client.exec_command(f'bluetoothctl info {MAC} 2>&1')
print(stdout.read().decode('utf-8', errors='replace'))

client.close()
