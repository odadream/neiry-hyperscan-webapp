import paramiko
import time
import sys
import io

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')

MAC = "FC:E3:27:DF:34:61"

client = paramiko.SSHClient()
client.set_missing_host_key_policy(paramiko.AutoAddPolicy())
client.connect('192.168.88.20', username='root', password='orangepi', timeout=10)

# Check if expect is available
print("=== Checking for expect ===")
stdin, stdout, stderr = client.exec_command('which expect 2>&1')
expect_path = stdout.read().decode('utf-8', errors='replace').strip()
print(f"expect: {expect_path}")

if expect_path:
    # Create expect script
    expect_script = f'''#!/usr/bin/expect -f
set timeout 20
spawn gatttool -b {MAC} -t random -I
expect "LE]>"
send "connect\\r"
expect {{
    "Connection successful" {{ }}
    "Error" {{ exit 1 }}
    timeout {{ exit 1 }}
}}
expect "LE]>"
send "char-desc\\r"
expect "LE]>"
send "char-write-cmd 004C 3C000001\\r"
expect "LE]>"
send "quit\\r"
'''
    stdin, stdout, stderr = client.exec_command(f'cat > /tmp/gatt_expect.exp << "EOF"\n{expect_script}\nEOF\nchmod +x /tmp/gatt_expect.exp')
    
    print("\n=== Running expect script ===")
    stdin, stdout, stderr = client.exec_command('timeout 30 /tmp/gatt_expect.exp 2>&1')
    time.sleep(32)
    output = stdout.read().decode('utf-8', errors='replace')
    
    print("Output:")
    for line in output.split('\n'):
        print(line)
        if any(x in line.lower() for x in ['004c', 'error', 'success', 'connect', 'descriptor', 'handle', 'attr', 'connection']):
            print(f">>> {line}")
else:
    print("expect not found, trying alternative...")
    
    # Alternative: use python pexpect on OrangePi
    print("\n=== Trying python pexpect ===")
    py_script = f'''
import pexpect
import sys

child = pexpect.spawn("gatttool -b {MAC} -t random -I", timeout=20)
child.logfile = sys.stdout.buffer

child.expect("LE]>")
child.sendline("connect")
try:
    child.expect(["Connection successful", "Error"], timeout=15)
    print("\\n>>> CONNECT RESULT RECEIVED")
except pexpect.TIMEOUT:
    print("\\n>>> CONNECT TIMEOUT")

child.expect("LE]>")
child.sendline("char-desc")
child.expect("LE]>", timeout=10)

child.sendline("char-write-cmd 004C 3C000001")
child.expect("LE]>", timeout=10)

child.sendline("quit")
'''
    stdin, stdout, stderr = client.exec_command(f'python3 -c "{py_script}" 2>&1')
    time.sleep(35)
    output = stdout.read().decode('utf-8', errors='replace')
    print(output)

client.close()
