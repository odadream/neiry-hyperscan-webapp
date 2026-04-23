import paramiko
import time
import sys
import io

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')

MAC = "FC:E3:27:DF:34:61"

client = paramiko.SSHClient()
client.set_missing_host_key_policy(paramiko.AutoAddPolicy())
client.connect('192.168.88.20', username='root', password='orangepi', timeout=10)

# Create script with delays using 'sleep' command (supported in gatttool interactive)
gatt_script = """connect
sleep 5
char-desc
sleep 2
char-write-cmd 004C 3C000001
sleep 2
quit
"""

stdin, stdout, stderr = client.exec_command(f'cat > /tmp/gatt_script.txt << "EOF"\n{gatt_script}\nEOF\n')

print("=== Running gatttool with delays ===")
stdin, stdout, stderr = client.exec_command(
    f'timeout 30 gatttool -b {MAC} -t random -I < /tmp/gatt_script.txt 2>&1'
)
time.sleep(32)
gatt_output = stdout.read().decode('utf-8', errors='replace')

print("Output:")
for line in gatt_output.split('\n'):
    print(line)
    if any(x in line.lower() for x in ['004c', 'error', 'success', 'connect', 'descriptor', 'handle', 'attr']):
        print(f">>> {line}")

client.close()
