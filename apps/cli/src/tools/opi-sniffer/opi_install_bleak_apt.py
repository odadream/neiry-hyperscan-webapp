import paramiko
import time
import sys
import io

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')

client = paramiko.SSHClient()
client.set_missing_host_key_policy(paramiko.AutoAddPolicy())
client.connect('192.168.88.20', username='root', password='orangepi', timeout=10)

# Install python3-pip and bleak
print("=== Installing python3-pip ===")
stdin, stdout, stderr = client.exec_command('apt-get install -y python3-pip 2>&1')
time.sleep(30)
output = stdout.read().decode('utf-8', errors='replace')
print("Output (last 20 lines):")
for line in output.split('\n')[-20:]:
    print(line)

print("\n=== Installing bleak ===")
stdin, stdout, stderr = client.exec_command('pip3 install bleak 2>&1')
time.sleep(60)
output = stdout.read().decode('utf-8', errors='replace')
print("Output (last 30 lines):")
for line in output.split('\n')[-30:]:
    print(line)

client.close()
