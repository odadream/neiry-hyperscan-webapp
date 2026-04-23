import paramiko
import time
import sys
import io

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')

MAC = "FC:E3:27:DF:34:61"

client = paramiko.SSHClient()
client.set_missing_host_key_policy(paramiko.AutoAddPolicy())
client.connect('192.168.88.20', username='root', password='orangepi', timeout=10)

# Use interactive gatttool with a script
print("=== Interactive gatttool session ===")

# Create a script file for gatttool commands
gatt_script = """connect
char-desc
char-write-cmd 004C 3C000001
quit
"""

stdin, stdout, stderr = client.exec_command(f'cat > /tmp/gatt_script.txt << "EOF"\n{gatt_script}\nEOF\n')
print("Script created")

# Run gatttool in interactive mode with script
print("\n=== Running gatttool ===")
stdin, stdout, stderr = client.exec_command(
    f'timeout 20 gatttool -b {MAC} -t random -I < /tmp/gatt_script.txt 2>&1'
)
time.sleep(22)
gatt_output = stdout.read().decode('utf-8', errors='replace')
gatt_errors = stderr.read().decode('utf-8', errors='replace')

print("Output:")
for line in gatt_output.split('\n'):
    print(line)
    if any(x in line.lower() for x in ['004c', 'error', 'success', 'connect', 'descriptor']):
        print(f">>> {line}")

if gatt_errors:
    print("Errors:", gatt_errors)

client.close()
