import paramiko
import time
import sys
import io

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')

MAC = "FC:E3:27:DF:34:61"
MAC_DBUS = "dev_FC_E3_27_DF_34_61"  # D-Bus path format

client = paramiko.SSHClient()
client.set_missing_host_key_policy(paramiko.AutoAddPolicy())
client.connect('192.168.88.20', username='root', password='orangepi', timeout=10)

# Check D-Bus interfaces available
print("=== Checking D-Bus interfaces ===")
stdin, stdout, stderr = client.exec_command(
    f'dbus-send --system --print-reply --dest=org.bluez /org/bluez/hci1/{MAC_DBUS} org.freedesktop.DBus.Introspectable.Introspect 2>&1 | head -50'
)
time.sleep(5)
print(stdout.read().decode('utf-8', errors='replace'))

# Try to use BlueZ GattCharacteristic1 WriteValue method
# First find the device path
print("\n=== Listing D-Bus paths ===")
stdin, stdout, stderr = client.exec_command(
    'dbus-send --system --print-reply --dest=org.bluez / org.freedesktop.DBus.ObjectManager.GetManagedObjects 2>&1 | grep -i "fc_e3_27" | head -20'
)
time.sleep(5)
print(stdout.read().decode('utf-8', errors='replace'))

# Alternative: use Python dbus on OrangePi
print("\n=== Trying Python dbus ===")
py_script = f'''
import dbus
import dbus.mainloop.glib
from gi.repository import GLib

bus = dbus.SystemBus()

# Find device
manager = dbus.Interface(bus.get_object('org.bluez', '/'), 'org.freedesktop.DBus.ObjectManager')
objects = manager.GetManagedObjects()

for path, interfaces in objects.items():
    if 'org.bluez.Device1' in interfaces:
        dev = interfaces['org.bluez.Device1']
        if dev.get('Address', '') == '{MAC}':
            print(f"Found device: {{path}}")
            print(f"Connected: {{dev.get('Connected', False)}}")
            
    if 'org.bluez.GattCharacteristic1' in interfaces:
        char = interfaces['org.bluez.GattCharacteristic1']
        handle = char.get('Handle', 0)
        if handle == 0x004C or handle == 76:
            print(f"Found char 0x004C: {{path}}")
            print(f"UUID: {{char.get('UUID', '')}}")
'''

stdin, stdout, stderr = client.exec_command(f'python3 -c "{py_script}" 2>&1')
time.sleep(8)
print(stdout.read().decode('utf-8', errors='replace'))

client.close()
