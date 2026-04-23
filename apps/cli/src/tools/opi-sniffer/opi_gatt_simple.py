import paramiko
import time
import sys
import io

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')

MAC = "FC:E3:27:DF:34:61"

client = paramiko.SSHClient()
client.set_missing_host_key_policy(paramiko.AutoAddPolicy())
client.connect('192.168.88.20', username='root', password='orangepi', timeout=10)

# Check gatttool help for write options
print("=== gatttool help-char-read-write ===")
stdin, stdout, stderr = client.exec_command('gatttool --help-char-read-write 2>&1')
print(stdout.read().decode('utf-8', errors='replace'))

# Try non-interactive write
print("\n=== Non-interactive write to 0x004C ===")
stdin, stdout, stderr = client.exec_command(
    f'timeout 15 gatttool -b {MAC} -t random --char-write-req -a 0x004C -n 3C000001 2>&1'
)
time.sleep(17)
output = stdout.read().decode('utf-8', errors='replace')
errors = stderr.read().decode('utf-8', errors='replace')
print("Output:", output)
if errors:
    print("Errors:", errors)

# Try with hex handle format
print("\n=== Write with 0x004C format ===")
stdin, stdout, stderr = client.exec_command(
    f'timeout 15 gatttool -b {MAC} -t random --char-write-req -a 004C -n 3C000001 2>&1'
)
time.sleep(17)
output = stdout.read().decode('utf-8', errors='replace')
print("Output:", output)

client.close()
