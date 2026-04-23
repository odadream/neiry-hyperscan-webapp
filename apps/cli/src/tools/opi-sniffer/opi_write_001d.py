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

# Try various values on handle 0x001D
print("\n=== Trying various values on 0x001D ===")

expect_script = f'''#!/usr/bin/expect -f
set timeout 30
spawn gatttool -b {MAC} -t random -I
expect "LE]>"
send "connect\\r"
expect "Connection successful"
expect "LE]>"

# Enable notifications on all notify characteristics
send "char-write-cmd 001A 0100\\r"
sleep 1
expect "LE]>"

send "char-write-cmd 0025 0100\\r"
sleep 1
expect "LE]>"

send "char-write-cmd 0029 0100\\r"
sleep 1
expect "LE]>"

send "char-write-cmd 002D 0100\\r"
sleep 1
expect "LE]>"

# Try different start commands on 0x001D
# Based on SDK behavior, maybe need to send specific packet

# Try: 01 (simple start)
send "char-write-cmd 001D 01\\r"
sleep 2
expect "LE]>"

# Try: 0100 (2 bytes)
send "char-write-cmd 001D 0100\\r"
sleep 2
expect "LE]>"

# Try: 0001 (2 bytes LE)
send "char-write-cmd 001D 0001\\r"
sleep 2
expect "LE]>"

# Try: 3C000001 (from ETW capture)
send "char-write-cmd 001D 3C000001\\r"
sleep 2
expect "LE]>"

# Try: A5 (common Nordic start byte)
send "char-write-cmd 001D A5\\r"
sleep 2
expect "LE]>"

send "quit\\r"
'''

stdin, stdout, stderr = client.exec_command(f'cat > /tmp/gatt_001d.exp << "EOF"\n{expect_script}\nEOF\nchmod 755 /tmp/gatt_001d.exp')
stdin, stdout, stderr = client.exec_command('expect /tmp/gatt_001d.exp 2>&1')
time.sleep(40)
output = stdout.read().decode('utf-8', errors='replace')

print("Output:")
for line in output.split('\n'):
    print(line)
    if any(x in line.lower() for x in ['notification', '001d', '0019', 'error', 'indication']):
        print(f">>> {line}")

client.close()
