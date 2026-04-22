import paramiko
import sys
import io

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')

client = paramiko.SSHClient()
client.set_missing_host_key_policy(paramiko.AutoAddPolicy())
client.connect('192.168.88.20', username='root', password='orangepi', timeout=10)

# Kill all gatttool and expect processes
print("=== Killing processes ===")
stdin, stdout, stderr = client.exec_command('pkill -9 -f gatttool; pkill -9 -f expect; sleep 1; echo "Killed"')
print(stdout.read().decode('utf-8', errors='replace'))

# Check if Headband is still connected
print("\n=== Headband status ===")
stdin, stdout, stderr = client.exec_command('bluetoothctl info FC:E3:27:DF:34:61 2>&1')
print(stdout.read().decode('utf-8', errors='replace'))

client.close()
