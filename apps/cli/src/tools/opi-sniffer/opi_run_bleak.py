import paramiko
import time
import sys
import io

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')

client = paramiko.SSHClient()
client.set_missing_host_key_policy(paramiko.AutoAddPolicy())
client.connect('192.168.88.20', username='root', password='orangepi', timeout=10)

# First disconnect via bluetoothctl to free the connection
print("=== Disconnecting bluetoothctl ===")
stdin, stdout, stderr = client.exec_command('bluetoothctl disconnect FC:E3:27:DF:34:61 2>&1')
time.sleep(5)
print(stdout.read().decode('utf-8', errors='replace'))

# Copy script to OrangePi and run
print("\n=== Copying script ===")
with open('opi_bleak_script.py', 'r') as f:
    script_content = f.read()

stdin, stdout, stderr = client.exec_command(f'cat > /tmp/bleak_test.py << "EOF"\n{script_content}\nEOF\necho "Copied"')
print(stdout.read().decode('utf-8', errors='replace'))

print("\n=== Running bleak script ===")
stdin, stdout, stderr = client.exec_command('python3 /tmp/bleak_test.py 2>&1')
time.sleep(20)
output = stdout.read().decode('utf-8', errors='replace')
errors = stderr.read().decode('utf-8', errors='replace')

print("Output:")
for line in output.split('\n'):
    print(line)
    if any(x in line.lower() for x in ['004c', 'error', 'success', 'write', 'handle']):
        print(f">>> {line}")

if errors:
    print("Errors:", errors)

client.close()
