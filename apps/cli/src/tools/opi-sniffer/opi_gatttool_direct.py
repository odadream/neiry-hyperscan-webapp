import paramiko
import time
import sys
import io

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')

MAC = "FC:E3:27:DF:34:61"

client = paramiko.SSHClient()
client.set_missing_host_key_policy(paramiko.AutoAddPolicy())
client.connect('192.168.88.20', username='root', password='orangepi', timeout=10)

# First, remove device from bluetoothd to free it
print("=== Removing device from bluetoothd ===")
stdin, stdout, stderr = client.exec_command(f'bluetoothctl remove {MAC} 2>&1')
time.sleep(5)
print(stdout.read().decode('utf-8', errors='replace'))

# Now use gatttool directly (it will handle pairing/connection itself)
print("\n=== Using gatttool directly ===")

# Create expect script for full session
expect_script = f'''#!/usr/bin/expect -f
set timeout 30
spawn gatttool -b {MAC} -t random -I
expect "LE]>"
send "connect\\r"
expect {{
    "Connection successful" {{ puts ">>> CONNECTED" }}
    "Error" {{ puts ">>> CONNECT ERROR: $expect_out(buffer)"; exit 1 }}
    timeout {{ puts ">>> CONNECT TIMEOUT"; exit 1 }}
}}
expect "LE]>"

# List characteristics handles
send "char-read-uuid 00002a00-0000-1000-8000-00805f9b34fb\\r"
expect "LE]>"

# Try to write to handle 0x004C using char-write-cmd
send "char-write-cmd 004C 3C000001\\r"
expect {{
    "Error" {{ puts ">>> WRITE ERROR" }}
    "LE]>" {{ puts ">>> WRITE COMMAND SENT" }}
}}

# Wait and check
sleep 3
send "quit\\r"
'''

stdin, stdout, stderr = client.exec_command(f'cat > /tmp/gatt_direct.exp << "EOF"\n{expect_script}\nEOF\nchmod +x /tmp/gatt_direct.exp')

stdin, stdout, stderr = client.exec_command('/tmp/gatt_direct.exp 2>&1')
time.sleep(35)
output = stdout.read().decode('utf-8', errors='replace')

print("Output:")
for line in output.split('\n'):
    print(line)
    if any(x in line.lower() for x in ['004c', 'error', 'success', 'connect', 'write', 'command']):
        print(f">>> {line}")

client.close()
