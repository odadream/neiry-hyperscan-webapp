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

# Write to VALUE handles (not declaration handles)
print("\n=== Writing to value handles ===")

expect_script = f'''#!/usr/bin/expect -f
set timeout 30
spawn gatttool -b {MAC} -t random -I
expect "LE]>"
send "connect\\r"
expect "Connection successful"
expect "LE]>"

# Enable notifications on 0x0019 (7e400002) - CCCD is at 0x001A
send "char-write-cmd 001A 0100\\r"
sleep 1
expect "LE]>"

# Write to 0x001D (7e400003 value handle, write property)
# Try different values
send "char-write-cmd 001D 3C000001\\r"
sleep 1
expect "LE]>"

send "char-write-cmd 001D 01000000\\r"
sleep 1
expect "LE]>"

send "char-write-cmd 001D 00000001\\r"
sleep 1
expect "LE]>"

# Write to 0x0031 (8ec90003 value handle, write+indicate)
send "char-write-cmd 0031 3C000001\\r"
sleep 1
expect "LE]>"

send "char-write-cmd 0031 0100\\r"
sleep 1
expect "LE]>"

# Enable indicate on 0x0031 - CCCD is at 0x0032
send "char-write-cmd 0032 0200\\r"
sleep 1
expect "LE]>"

send "quit\\r"
'''

stdin, stdout, stderr = client.exec_command(f'cat > /tmp/gatt_values.exp << "EOF"\n{expect_script}\nEOF\nchmod 755 /tmp/gatt_values.exp')
stdin, stdout, stderr = client.exec_command('expect /tmp/gatt_values.exp 2>&1')
time.sleep(35)
output = stdout.read().decode('utf-8', errors='replace')

print("Output:")
for line in output.split('\n'):
    print(line)
    if any(x in line.lower() for x in ['001d', '0031', '0032', '001a', 'error', 'write']):
        print(f">>> {line}")

client.close()
