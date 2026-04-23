import paramiko
import time
import sys
import io

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')

client = paramiko.SSHClient()
client.set_missing_host_key_policy(paramiko.AutoAddPolicy())
client.connect('192.168.88.20', username='root', password='orangepi', timeout=10)

# Install bleak with --break-system-packages
print("=== Installing bleak ===")
stdin, stdout, stderr = client.exec_command('pip3 install --break-system-packages bleak 2>&1')
time.sleep(60)
output = stdout.read().decode('utf-8', errors='replace')
errors = stderr.read().decode('utf-8', errors='replace')

print("Output (last 30 lines):")
for line in output.split('\n')[-30:]:
    print(line)

if errors:
    print("\nErrors (last 10 lines):")
    for line in errors.split('\n')[-10:]:
        print(line)

client.close()
