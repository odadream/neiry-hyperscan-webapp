import paramiko
import time
import sys
import io

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')

MAC = "FC:E3:27:DF:34:61"

client = paramiko.SSHClient()
client.set_missing_host_key_policy(paramiko.AutoAddPolicy())
client.connect('192.168.88.20', username='root', password='orangepi', timeout=10)

# Create expect script with better handling
expect_script = f'''#!/usr/bin/expect -f
set timeout 30
spawn gatttool -b {MAC} -t random -I
expect "LE]>"
send "connect\\r"
expect {{
    "Connection successful" {{ puts ">>> CONNECTED" }}
    "Error" {{ puts ">>> CONNECT ERROR"; exit 1 }}
    timeout {{ puts ">>> CONNECT TIMEOUT"; exit 1 }}
}}
expect "LE]>"

# List descriptors with longer timeout
send "char-desc\\r"
set desc_output ""
set timeout 10
expect {{
    -re "handle = 0x(\\\\w+)" {{
        set desc_output "$expect_out(0,string)\\n"
        exp_continue
    }}
    "LE]>" {{ puts ">>> DESC LISTING DONE" }}
    timeout {{ puts ">>> DESC TIMEOUT" }}
}}

# Write to handle 0x004C
send "char-write-cmd 004C 3C000001\\r"
expect {{
    "LE]>" {{ puts ">>> WRITE COMMAND SENT" }}
    timeout {{ puts ">>> WRITE TIMEOUT" }}
}}

# Wait a bit and check if still connected
sleep 2
send "quit\\r"
'''

stdin, stdout, stderr = client.exec_command(f'cat > /tmp/gatt_final.exp << "EOF"\n{expect_script}\nEOF\nchmod +x /tmp/gatt_final.exp')

print("=== Running final gatttool test ===")
stdin, stdout, stderr = client.exec_command('timeout 40 /tmp/gatt_final.exp 2>&1')
time.sleep(42)
output = stdout.read().decode('utf-8', errors='replace')

print("Output:")
for line in output.split('\n'):
    print(line)
    if any(x in line.lower() for x in ['004c', 'error', 'success', 'connect', 'descriptor', 'handle', 'attr', 'connected', 'write']):
        print(f">>> {line}")

# Alternative: just do the write without char-desc first
print("\n=== Direct write test ===")
expect_script2 = f'''#!/usr/bin/expect -f
set timeout 20
spawn gatttool -b {MAC} -t random -I
expect "LE]>"
send "connect\\r"
expect "Connection successful"
expect "LE]>"
send "char-write-cmd 004C 3C000001\\r"
expect "LE]>"
sleep 3
send "quit\\r"
'''
stdin, stdout, stderr = client.exec_command(f'cat > /tmp/gatt_write.exp << "EOF"\n{expect_script2}\nEOF\nchmod +x /tmp/gatt_write.exp')

stdin, stdout, stderr = client.exec_command('timeout 30 /tmp/gatt_write.exp 2>&1')
time.sleep(32)
output2 = stdout.read().decode('utf-8', errors='replace')

print("Output:")
for line in output2.split('\n'):
    print(line)
    if any(x in line.lower() for x in ['004c', 'error', 'success', 'connect', 'write']):
        print(f">>> {line}")

client.close()
