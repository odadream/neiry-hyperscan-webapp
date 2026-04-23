import paramiko
import sys
import io

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')

client = paramiko.SSHClient()
client.set_missing_host_key_policy(paramiko.AutoAddPolicy())
client.connect('192.168.88.20', username='root', password='orangepi', timeout=10)

# Check bluetoothd status
print("=== bluetoothd status ===")
stdin, stdout, stderr = client.exec_command('ps aux | grep bluetoothd | grep -v grep')
print(stdout.read().decode('utf-8', errors='replace'))

# Check if we can still use bluetooth
print("\n=== Checking bluetoothctl ===")
stdin, stdout, stderr = client.exec_command('bluetoothctl show 2>&1')
print(stdout.read().decode('utf-8', errors='replace'))

# Check D-Bus
print("\n=== D-Bus check ===")
stdin, stdout, stderr = client.exec_command(
    'dbus-send --system --print-reply --dest=org.bluez / org.freedesktop.DBus.ObjectManager.GetManagedObjects 2>&1 | head -20'
)
print(stdout.read().decode('utf-8', errors='replace'))

client.close()
