import paramiko
import time
import sys
import io

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')

MAC = "FC:E3:27:DF:34:61"

client = paramiko.SSHClient()
client.set_missing_host_key_policy(paramiko.AutoAddPolicy())
client.connect('192.168.88.20', username='root', password='orangepi', timeout=10)

# Remove and reconnect with gatttool
print("=== Removing device ===")
stdin, stdout, stderr = client.exec_command(f'bluetoothctl remove {MAC} 2>&1')
time.sleep(3)

# Try writing to known writable characteristics
# From bleak discovery: handle 28 (0x001C) = 7e400003 (write property)
# handle 48 (0x0030) = 8ec90003 (write property)

print("\n=== Trying known writable characteristics ===")

expect_script = f'''#!/usr/bin/expect -f
set timeout 30
spawn gatttool -b {MAC} -t random -I
expect "LE]>"
send "connect\\r"
expect "Connection successful"
expect "LE]>"

# List characteristics
send "characteristics\\r"
sleep 2
expect "LE]>"

# Try handle 0x001C (7e400003, write property)
send "char-write-cmd 001C 3C000001\\r"
sleep 1
expect "LE]>"

# Try handle 0x001C with different values
send "char-write-cmd 001C 01000000\\r"
sleep 1
expect "LE]>"

# Try handle 0x0030 (8ec90003, write+indicate)
send "char-write-cmd 0030 3C000001\\r"
sleep 1
expect "LE]>"

# Try handle 0x0018 (7e400002, read+notify) - maybe need to enable notifications
send "char-write-cmd 0018 0100\\r"
sleep 1
expect "LE]>"

# Try handle 0x001F (7e400004, notify)
send "char-write-cmd 001F 0100\\r"
sleep 1
expect "LE]>"

send "quit\\r"
'''

stdin, stdout, stderr = client.exec_command(f'cat > /tmp/gatt_known.exp << "EOF"\n{expect_script}\nEOF\nchmod 755 /tmp/gatt_known.exp')
stdin, stdout, stderr = client.exec_command('expect /tmp/gatt_known.exp 2>&1')
time.sleep(35)
output = stdout.read().decode('utf-8', errors='replace')

print("Output:")
for line in output.split('\n'):
    print(line)
    if any(x in line.lower() for x in ['001c', '0030', '0018', '001f', 'error', 'write', 'handle', 'characteristics']):
        print(f">>> {line}")

client.close()
