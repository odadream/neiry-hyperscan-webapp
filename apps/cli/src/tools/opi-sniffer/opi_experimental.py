import paramiko
import time
import sys
import io

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')

MAC = "FC:E3:27:DF:34:61"

client = paramiko.SSHClient()
client.set_missing_host_key_policy(paramiko.AutoAddPolicy())
client.connect('192.168.88.20', username='root', password='orangepi', timeout=10)

# Restart bluetoothd with --experimental
print("=== Restarting bluetoothd with --experimental ===")
stdin, stdout, stderr = client.exec_command('''
# Stop bluetoothd
systemctl stop bluetooth

# Start with experimental
/usr/libexec/bluetooth/bluetoothd --experimental --nodetach &
sleep 3

# Check status
systemctl status bluetooth --no-pager 2>&1 || ps aux | grep bluetoothd
''')
time.sleep(8)
output = stdout.read().decode('utf-8', errors='replace')
errors = stderr.read().decode('utf-8', errors='replace')
print(output)
if errors:
    print("Errors:", errors)

# Now try to connect and use experimental features
print("\n=== Connecting ===")
stdin, stdout, stderr = client.exec_command(f'bluetoothctl connect {MAC} 2>&1')
time.sleep(10)
print(stdout.read().decode('utf-8', errors='replace'))

# Check if new D-Bus interfaces are available
print("\n=== Checking D-Bus for experimental interfaces ===")
stdin, stdout, stderr = client.exec_command(
    'dbus-send --system --print-reply --dest=org.bluez '
    '/org/bluez/hci1/dev_FC_E3_27_DF_34_61 '
    'org.freedesktop.DBus.Introspectable.Introspect 2>&1 | grep -i "interface"'
)
time.sleep(3)
print(stdout.read().decode('utf-8', errors='replace'))

client.close()
