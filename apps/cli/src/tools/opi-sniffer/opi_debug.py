import paramiko
import sys
import io

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')

client = paramiko.SSHClient()
client.set_missing_host_key_policy(paramiko.AutoAddPolicy())
client.connect('192.168.88.20', username='root', password='orangepi', timeout=10)

# Check dmesg for Bluetooth errors
print("=== dmesg | grep -i bluetooth ===")
stdin, stdout, stderr = client.exec_command('dmesg | grep -i bluetooth | tail -20')
print(stdout.read().decode('utf-8', errors='replace'))

# Check hci1 specifically
print("\n=== hciconfig -a hci1 ===")
stdin, stdout, stderr = client.exec_command('hciconfig -a hci1')
print(stdout.read().decode('utf-8', errors='replace'))

# Check if hci1 is blocked
print("\n=== rfkill ===")
stdin, stdout, stderr = client.exec_command('rfkill list')
print(stdout.read().decode('utf-8', errors='replace'))

# Check kernel modules
print("\n=== lsmod | grep bluetooth ===")
stdin, stdout, stderr = client.exec_command('lsmod | grep bluetooth')
print(stdout.read().decode('utf-8', errors='replace'))

# Try to power on hci1 explicitly
print("\n=== btmgmt info ===")
stdin, stdout, stderr = client.exec_command('btmgmt info')
print(stdout.read().decode('utf-8', errors='replace'))

client.close()
