import paramiko
import time
import sys
import io

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')

MAC = "FC:E3:27:DF:34:61"

client = paramiko.SSHClient()
client.set_missing_host_key_policy(paramiko.AutoAddPolicy())
client.connect('192.168.88.20', username='root', password='orangepi', timeout=10)

# Pair with Headband
print(f"=== Pairing with {MAC} ===")
stdin, stdout, stderr = client.exec_command(f'(echo "pair {MAC}"; sleep 5; echo "trust {MAC}"; sleep 2; echo "connect {MAC}"; sleep 5; echo "quit") | bluetoothctl 2>&1')
time.sleep(15)
output = stdout.read().decode('utf-8', errors='replace')

print("Output:")
for line in output.split('\n'):
    if any(x in line.lower() for x in ['pair', 'trust', 'connect', 'success', 'failed', 'error']):
        print(f">>> {line}")

# Check connection status
print(f"\n=== Connection status for {MAC} ===")
stdin, stdout, stderr = client.exec_command(f'bluetoothctl info {MAC} 2>&1')
info = stdout.read().decode('utf-8', errors='replace')
print(info)

# Check if connected
if 'Connected: yes' in info:
    print("\n✓ SUCCESSFULLY CONNECTED!")
else:
    print("\n✗ Not connected. Trying alternative...")
    # Try gatttool direct connect
    print(f"\n=== Trying gatttool direct connect ===")
    stdin, stdout, stderr = client.exec_command(f'timeout 10 gatttool -b {MAC} --interactive 2>&1 <<EOF\nconnect\nprimary\nquit\nEOF\n')
    time.sleep(12)
    gatt_output = stdout.read().decode('utf-8', errors='replace')
    print(gatt_output)

client.close()
