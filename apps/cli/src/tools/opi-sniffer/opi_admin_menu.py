import paramiko
import time
import sys
import io

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')

MAC = "FC:E3:27:DF:34:61"

client = paramiko.SSHClient()
client.set_missing_host_key_policy(paramiko.AutoAddPolicy())
client.connect('192.168.88.20', username='root', password='orangepi', timeout=10)

# Connect via bluetoothctl
print("=== Connecting ===")
stdin, stdout, stderr = client.exec_command(f'bluetoothctl connect {MAC} 2>&1')
time.sleep(8)
print(stdout.read().decode('utf-8', errors='replace'))

# Check admin menu
print("\n=== Checking admin menu ===")
bt_script = """menu admin
help
back
quit
"""

stdin, stdout, stderr = client.exec_command(f'cat > /tmp/bt_admin.txt << "EOF"\n{bt_script}\nEOF\n')
stdin, stdout, stderr = client.exec_command(f'bluetoothctl < /tmp/bt_admin.txt 2>&1')
time.sleep(5)
output = stdout.read().decode('utf-8', errors='replace')

print("Output:")
for line in output.split('\n'):
    print(line)
    if any(x in line.lower() for x in ['write', 'raw', 'handle', 'command', 'att']):
        print(f">>> {line}")

client.close()
