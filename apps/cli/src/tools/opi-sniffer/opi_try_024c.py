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

# Try different handles: 0x004C, 0x024C, 0x4C02 (various interpretations)
print("\n=== Trying different handles ===")

expect_script = f'''#!/usr/bin/expect -f
set timeout 30
spawn gatttool -b {MAC} -t random -I
expect "LE]>"
send "connect\\r"
expect "Connection successful"
expect "LE]>"

# Try handle 0x004C
send "char-write-cmd 004C 3C000001\\r"
sleep 1
expect "LE]>"

# Try handle 0x024C
send "char-write-cmd 024C 3C000001\\r"
sleep 1
expect "LE]>"

# Try handle 0x4C02
send "char-write-cmd 4C02 3C000001\\r"
sleep 1
expect "LE]>"

# Try handle 0x004C with different value format
send "char-write-cmd 004C 013C0000\\r"
sleep 1
expect "LE]>"

# Read handle 0x004C to check
send "char-read-hnd 004C\\r"
sleep 1
expect "LE]>"

send "quit\\r"
'''

stdin, stdout, stderr = client.exec_command(f'cat > /tmp/gatt_try.exp << "EOF"\n{expect_script}\nEOF\nchmod 755 /tmp/gatt_try.exp')
stdin, stdout, stderr = client.exec_command('expect /tmp/gatt_try.exp 2>&1')
time.sleep(35)
output = stdout.read().decode('utf-8', errors='replace')

print("Output:")
for line in output.split('\n'):
    print(line)
    if any(x in line.lower() for x in ['004c', '024c', '4c02', 'error', 'write', 'read']):
        print(f">>> {line}")

client.close()
