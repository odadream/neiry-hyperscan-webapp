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
time.sleep(10)
print(stdout.read().decode('utf-8', errors='replace'))

# Check all D-Bus interfaces on the device
print("\n=== Checking all D-Bus interfaces ===")
stdin, stdout, stderr = client.exec_command(
    'dbus-send --system --print-reply --dest=org.bluez '
    '/org/bluez/hci1/dev_FC_E3_27_DF_34_61 '
    'org.freedesktop.DBus.Introspectable.Introspect 2>&1'
)
time.sleep(3)
output = stdout.read().decode('utf-8', errors='replace')

# Look for any raw or experimental interfaces
for line in output.split('\n'):
    if 'interface' in line.lower():
        print(line)
    if any(x in line.lower() for x in ['raw', 'experimental', 'vendor', 'debug']):
        print(f">>> {line}")

# Try to use dbus-send to call WriteValue on a fabricated characteristic path
print("\n=== Trying D-Bus WriteValue with fabricated path ===")
stdin, stdout, stderr = client.exec_command(
    'dbus-send --system --print-reply --dest=org.bluez '
    '/org/bluez/hci1/dev_FC_E3_27_DF_34_61/service0017/char004c '
    'org.freedesktop.DBus.Introspectable.Introspect 2>&1'
)
time.sleep(3)
print(stdout.read().decode('utf-8', errors='replace'))

client.close()
