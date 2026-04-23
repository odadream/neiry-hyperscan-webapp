import paramiko
import time
import sys
import io

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')

MAC = "FC:E3:27:DF:34:61"

client = paramiko.SSHClient()
client.set_missing_host_key_policy(paramiko.AutoAddPolicy())
client.connect('192.168.88.20', username='root', password='orangepi', timeout=10)

# Detailed gatttool session with delays
expect_script = f'''#!/usr/bin/expect -f
set timeout 20
spawn gatttool -b {MAC} -t random -I
expect "LE]>"
send "connect\\r"
expect "Connection successful"
expect "LE]>"

# Read handle 0x004C
send "char-read-hnd 004C\\r"
sleep 2
expect "LE]>"

# Write to handle 0x004C
send "char-write-cmd 004C 3C000001\\r"
sleep 2
expect "LE]>"

# Read again to see if value changed
send "char-read-hnd 004C\\r"
sleep 2
expect "LE]>"

# List all handles to see what's available
send "char-desc\\r"
sleep 3
expect "LE]>"

send "quit\\r"
'''

stdin, stdout, stderr = client.exec_command(f'cat > /tmp/gatt_detail.exp << "EOF"\n{expect_script}\nEOF\nchmod 755 /tmp/gatt_detail.exp')
stdin, stdout, stderr = client.exec_command('expect /tmp/gatt_detail.exp 2>&1')
time.sleep(30)
output = stdout.read().decode('utf-8', errors='replace')

print("Full output:")
print(output)

# Extract interesting lines
print("\n=== Interesting lines ===")
for line in output.split('\n'):
    if any(x in line.lower() for x in ['004c', 'error', 'read', 'value', 'descriptor', 'handle', 'write', 'characteristic']):
        print(f">>> {line}")

client.close()
