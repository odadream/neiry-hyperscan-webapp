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

# Try Nordic DFU sequence
print("\n=== Trying Nordic DFU sequence ===")

expect_script = f'''#!/usr/bin/expect -f
set timeout 30
spawn gatttool -b {MAC} -t random -I
expect "LE]>"
send "connect\\r"
expect "Connection successful"
expect "LE]>"

# Enable indicate on 0x0032 (CCCD for 8ec90003)
send "char-write-cmd 0032 0200\\r"
sleep 2
expect "LE]>"

# Write to 0x0031 (8ec90003 value handle)
# Try Nordic DFU start packet: 0x01 0x04 (start DFU, type=application)
send "char-write-cmd 0031 0104\\r"
sleep 2
expect "LE]>"

# Try: 0x06 (DFU initialization)
send "char-write-cmd 0031 06\\r"
sleep 2
expect "LE]>"

# Enable notifications on all
send "char-write-cmd 001A 0100\\r"
sleep 1
expect "LE]>"

send "char-write-cmd 0021 0100\\r"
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

# Now try writing 0x004C again
send "char-write-cmd 004C 3C000001\\r"
sleep 2
expect "LE]>"

# Try reading 0x004C
send "char-read-hnd 004C\\r"
sleep 2
expect "LE]>"

send "quit\\r"
'''

stdin, stdout, stderr = client.exec_command(f'cat > /tmp/gatt_dfu.exp << "EOF"\n{expect_script}\nEOF\nchmod 755 /tmp/gatt_dfu.exp')
stdin, stdout, stderr = client.exec_command('expect /tmp/gatt_dfu.exp 2>&1')
time.sleep(40)
output = stdout.read().decode('utf-8', errors='replace')

print("Output:")
for line in output.split('\n'):
    print(line)
    if any(x in line.lower() for x in ['notification', 'indication', '004c', '0031', '0032', 'error']):
        print(f">>> {line}")

client.close()
