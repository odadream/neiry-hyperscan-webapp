import paramiko
import time
import sys
import io

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')

MAC = "FC:E3:27:DF:34:61"

client = paramiko.SSHClient()
client.set_missing_host_key_policy(paramiko.AutoAddPolicy())
client.connect('192.168.88.20', username='root', password='orangepi', timeout=10)

# First, we need to create an ACL connection to the device
# Then send ATT Write Command

# Check if we can use btmgmt or hcitool for raw commands
print("=== Checking available tools ===")
stdin, stdout, stderr = client.exec_command('which btmgmt; which hcitool; which btmon')
print(stdout.read().decode('utf-8', errors='replace'))

# Check current connection handle
print("\n=== Checking HCI connection ===")
stdin, stdout, stderr = client.exec_command('hcitool con 2>&1')
print(stdout.read().decode('utf-8', errors='replace'))

# Try to create LE connection using hcitool
print("\n=== Creating LE connection ===")
stdin, stdout, stderr = client.exec_command(
    f'timeout 15 hcitool -i hci1 lecc --random {MAC} 2>&1'
)
time.sleep(17)
output = stdout.read().decode('utf-8', errors='replace')
print("Output:", output)

# Check connection handle again
print("\n=== Connection status after lecc ===")
stdin, stdout, stderr = client.exec_command('hcitool con 2>&1')
print(stdout.read().decode('utf-8', errors='replace'))

client.close()
