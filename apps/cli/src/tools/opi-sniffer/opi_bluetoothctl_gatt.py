import paramiko
import time
import sys
import io

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')

MAC = "FC:E3:27:DF:34:61"

client = paramiko.SSHClient()
client.set_missing_host_key_policy(paramiko.AutoAddPolicy())
client.connect('192.168.88.20', username='root', password='orangepi', timeout=10)

# First connect via bluetoothctl
print("=== Connecting via bluetoothctl ===")
stdin, stdout, stderr = client.exec_command(f'bluetoothctl connect {MAC} 2>&1')
time.sleep(10)
connect_output = stdout.read().decode('utf-8', errors='replace')
print(connect_output)

# Check if connected
print("\n=== Connection status ===")
stdin, stdout, stderr = client.exec_command(f'bluetoothctl info {MAC} 2>&1')
info = stdout.read().decode('utf-8', errors='replace')
print(info)

if 'Connected: yes' not in info:
    print("Not connected, aborting")
    client.close()
    sys.exit(1)

# Use bluetoothctl gatt menu to write
print("\n=== Using bluetoothctl gatt menu ===")
# The command sequence:
# menu gatt
# list-attributes
# write-value 0x004C --value 0x3C000001 --type command

bt_script = f"""menu gatt
list-attributes
write-value 0x004C --value 0x3C000001 --type command
back
quit
"""

stdin, stdout, stderr = client.exec_command(f'cat > /tmp/bt_gatt.txt << "EOF"\n{bt_script}\nEOF\n')

stdin, stdout, stderr = client.exec_command(f'bluetoothctl < /tmp/bt_gatt.txt 2>&1')
time.sleep(10)
gatt_output = stdout.read().decode('utf-8', errors='replace')

print("Output:")
for line in gatt_output.split('\n'):
    print(line)
    if any(x in line.lower() for x in ['004c', 'error', 'success', 'write', 'attribute', 'handle']):
        print(f">>> {line}")

client.close()
