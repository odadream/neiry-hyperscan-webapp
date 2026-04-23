import paramiko
import time
import sys
import io

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')

MAC = "FC:E3:27:DF:34:61"

client = paramiko.SSHClient()
client.set_missing_host_key_policy(paramiko.AutoAddPolicy())
client.connect('192.168.88.20', username='root', password='orangepi', timeout=10)

# Check if still connected via gatttool
print("=== Checking gatttool connection ===")
stdin, stdout, stderr = client.exec_command('ps aux | grep gatttool | grep -v grep')
print(stdout.read().decode('utf-8', errors='replace'))

# Check if device is connected via bluetoothctl
print("\n=== Checking bluetoothctl ===")
stdin, stdout, stderr = client.exec_command(f'bluetoothctl info {MAC} 2>&1 | grep -E "Connected|ServicesResolved"')
print(stdout.read().decode('utf-8', errors='replace'))

# Try to read from handle 0x004C to see if it exists
print("\n=== Trying to read handle 0x004C ===")
expect_script = f'''#!/usr/bin/expect -f
set timeout 10
spawn gatttool -b {MAC} -t random -I
expect "LE]>"
send "connect\\r"
expect "Connection successful"
expect "LE]>"
send "char-read-hnd 004C\\r"
expect {{
    "Error" {{ puts ">>> READ ERROR" }}
    "LE]>" {{ puts ">>> READ DONE" }}
}}
sleep 2
send "quit\\r"
'''

stdin, stdout, stderr = client.exec_command(f'cat > /tmp/gatt_read.exp << "EOF"\n{expect_script}\nEOF\nchmod 755 /tmp/gatt_read.exp')
stdin, stdout, stderr = client.exec_command('expect /tmp/gatt_read.exp 2>&1')
time.sleep(15)
output = stdout.read().decode('utf-8', errors='replace')

print("Output:")
for line in output.split('\n'):
    print(line)
    if any(x in line.lower() for x in ['004c', 'error', 'read', 'value', 'descriptor']):
        print(f">>> {line}")

client.close()
