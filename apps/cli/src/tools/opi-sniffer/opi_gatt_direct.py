import paramiko
import time
import sys
import io

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')

MAC = "FC:E3:27:DF:34:61"

client = paramiko.SSHClient()
client.set_missing_host_key_policy(paramiko.AutoAddPolicy())
client.connect('192.168.88.20', username='root', password='orangepi', timeout=10)

# Disconnect via bluetoothctl first
print("=== Disconnecting via bluetoothctl ===")
stdin, stdout, stderr = client.exec_command(f'bluetoothctl disconnect {MAC} 2>&1')
print(stdout.read().decode('utf-8', errors='replace'))
time.sleep(2)

# Verify disconnected
print("\n=== Checking status ===")
stdin, stdout, stderr = client.exec_command(f'bluetoothctl info {MAC} 2>&1')
info = stdout.read().decode('utf-8', errors='replace')
print(info)

if 'Connected: yes' in info:
    print("Still connected, forcing disconnect...")
    client.exec_command(f'bluetoothctl remove {MAC} 2>&1')
    time.sleep(2)

# Now use gatttool
print("\n=== Connecting with gatttool ===")
gatt_script = """connect
char-desc
char-write-cmd 004C 3C000001
quit
"""

stdin, stdout, stderr = client.exec_command(f'cat > /tmp/gatt_script.txt << "EOF"\n{gatt_script}\nEOF\n')

stdin, stdout, stderr = client.exec_command(
    f'timeout 20 gatttool -b {MAC} -t random -I < /tmp/gatt_script.txt 2>&1'
)
time.sleep(22)
gatt_output = stdout.read().decode('utf-8', errors='replace')

print("Output:")
for line in gatt_output.split('\n'):
    print(line)
    if any(x in line.lower() for x in ['004c', 'error', 'success', 'connect', 'descriptor', 'handle']):
        print(f">>> {line}")

client.close()
