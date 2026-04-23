import paramiko
import time
import sys
import io

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')

MAC = "FC:E3:27:DF:34:61"

client = paramiko.SSHClient()
client.set_missing_host_key_policy(paramiko.AutoAddPolicy())
client.connect('192.168.88.20', username='root', password='orangepi', timeout=10)

# Connect
print("=== Connecting ===")
stdin, stdout, stderr = client.exec_command(f'bluetoothctl connect {MAC} 2>&1')
time.sleep(8)
print(stdout.read().decode('utf-8', errors='replace'))

# Try select-attribute with full path and write
print("\n=== Trying select-attribute with path ===")
bt_script = """menu gatt
select-attribute /org/bluez/hci1/dev_FC_E3_27_DF_34_61/service0017/char004c
write 0x3C 0x00 0x00 0x01 command
back
quit
"""

stdin, stdout, stderr = client.exec_command(f'cat > /tmp/bt_path.txt << "EOF"\n{bt_script}\nEOF\n')
stdin, stdout, stderr = client.exec_command(f'bluetoothctl < /tmp/bt_path.txt 2>&1')
time.sleep(10)
output = stdout.read().decode('utf-8', errors='replace')

print("Output:")
for line in output.split('\n'):
    print(line)
    if any(x in line.lower() for x in ['004c', 'error', 'success', 'write', 'command', 'failed', 'not supported']):
        print(f">>> {line}")

# Also try using dbus-send directly to WriteValue
print("\n=== Trying dbus-send WriteValue ===")
stdin, stdout, stderr = client.exec_command(
    'dbus-send --system --print-reply --dest=org.bluez '
    '/org/bluez/hci1/dev_FC_E3_27_DF_34_61/service0017/char004c '
    'org.bluez.GattCharacteristic1.WriteValue '
    'array:byte:0x3C,0x00,0x00,0x01 '
    'dict:string:variant:"type","command" '
    '2>&1'
)
time.sleep(5)
print(stdout.read().decode('utf-8', errors='replace'))

client.close()
