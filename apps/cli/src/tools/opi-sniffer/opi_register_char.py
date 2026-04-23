import paramiko
import time
import sys
import io

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')

MAC = "FC:E3:27:DF:34:61"

client = paramiko.SSHClient()
client.set_missing_host_key_policy(paramiko.AutoAddPolicy())
client.connect('192.168.88.20', username='root', password='orangepi', timeout=10)

# Connect first
print("=== Connecting ===")
stdin, stdout, stderr = client.exec_command(f'bluetoothctl connect {MAC} 2>&1')
time.sleep(8)
print(stdout.read().decode('utf-8', errors='replace'))

# Try to register a characteristic at handle 0x004C
# This might allow us to write to it
print("\n=== Registering characteristic at handle 0x004C ===")
bt_script = """menu gatt
register-characteristic 00000000-0000-0000-0000-000000000000 read,write 0x004C
back
quit
"""

stdin, stdout, stderr = client.exec_command(f'cat > /tmp/bt_reg.txt << "EOF"\n{bt_script}\nEOF\n')
stdin, stdout, stderr = client.exec_command(f'bluetoothctl < /tmp/bt_reg.txt 2>&1')
time.sleep(8)
output = stdout.read().decode('utf-8', errors='replace')
print(output)

# Alternative: Try using dbus-send to directly call WriteValue on a fabricated path
print("\n=== Trying direct D-Bus WriteValue ===")
# Even if characteristic doesn't exist in discovery, try writing to it via D-Bus
# by fabricating the path

stdin, stdout, stderr = client.exec_command(
    'dbus-send --system --print-reply --dest=org.bluez '
    '/org/bluez/hci1/dev_FC_E3_27_DF_34_61/service0017/char004c '
    'org.freedesktop.DBus.Introspectable.Introspect 2>&1'
)
time.sleep(3)
print(stdout.read().decode('utf-8', errors='replace'))

client.close()
