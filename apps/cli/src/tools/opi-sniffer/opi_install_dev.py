import paramiko
import time
import sys
import io

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')

client = paramiko.SSHClient()
client.set_missing_host_key_policy(paramiko.AutoAddPolicy())
client.connect('192.168.88.20', username='root', password='orangepi', timeout=10)

# Install libbluetooth-dev
print("=== Installing libbluetooth-dev ===")
stdin, stdout, stderr = client.exec_command('apt-get update && apt-get install -y libbluetooth-dev 2>&1')
time.sleep(60)
output = stdout.read().decode('utf-8', errors='replace')
errors = stderr.read().decode('utf-8', errors='replace')

print("Output (last 50 lines):")
lines = output.split('\n')
for line in lines[-50:]:
    print(line)

if errors:
    print("\nErrors (last 20 lines):")
    err_lines = errors.split('\n')
    for line in err_lines[-20:]:
        print(line)

client.close()
