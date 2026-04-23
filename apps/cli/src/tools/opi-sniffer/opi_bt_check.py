import paramiko
import sys
import io

# Force UTF-8 output
sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')

client = paramiko.SSHClient()
client.set_missing_host_key_policy(paramiko.AutoAddPolicy())
client.connect('192.168.88.20', username='root', password='orangepi', timeout=10)

# Check Bluetooth adapter status
print("=== hciconfig ===")
stdin, stdout, stderr = client.exec_command('hciconfig')
print(stdout.read().decode('utf-8', errors='replace'))

print("\n=== systemctl status bluetooth ===")
stdin, stdout, stderr = client.exec_command('systemctl status bluetooth --no-pager 2>&1')
print(stdout.read().decode('utf-8', errors='replace'))

print("\n=== rfkill ===")
stdin, stdout, stderr = client.exec_command('rfkill list 2>&1')
print(stdout.read().decode('utf-8', errors='replace'))

# Reset adapter
print("\n=== Resetting hci0 ===")
stdin, stdout, stderr = client.exec_command('hciconfig hci0 down && hciconfig hci0 up && echo "Reset OK"')
print(stdout.read().decode('utf-8', errors='replace'))

client.close()
