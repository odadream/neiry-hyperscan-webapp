import paramiko
import time
import sys
import io

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')

MAC = "FC:E3:27:DF:34:61"

# The command from ETW capture: 0x0B2007004C023C000001
# ATT Write Command to handle 0x004C with value 0x3C000001
# In gatttool: handle is 0x004C, value is 3C000001

client = paramiko.SSHClient()
client.set_missing_host_key_policy(paramiko.AutoAddPolicy())
client.connect('192.168.88.20', username='root', password='orangepi', timeout=10)

# First, list all handles using gatttool
print("=== Listing all handles ===")
stdin, stdout, stderr = client.exec_command(f'timeout 10 gatttool -b {MAC} --char-desc 2>&1')
time.sleep(12)
handles_output = stdout.read().decode('utf-8', errors='replace')
print(handles_output)

# Check if handle 0x004C exists
if '004c' in handles_output.lower():
    print("\n✓ Handle 0x004C FOUND!")
else:
    print("\n✗ Handle 0x004C NOT found in standard discovery")
    print("Will try raw write anyway...")

# Try raw write to handle 0x004C
print("\n=== Raw write to handle 0x004C ===")
print("Command: char-write-cmd 0x004C 3C000001")

stdin, stdout, stderr = client.exec_command(
    f'timeout 15 gatttool -b {MAC} --char-write-req -a 0x004C -n 3C000001 2>&1'
)
time.sleep(15)
write_output = stdout.read().decode('utf-8', errors='replace')
write_errors = stderr.read().decode('utf-8', errors='replace')

print("Output:")
print(write_output)
if write_errors:
    print("Errors:", write_errors)

# Also try write without response (ATT Write Command)
print("\n=== Raw write (no response) to handle 0x004C ===")
stdin, stdout, stderr = client.exec_command(
    f'timeout 15 gatttool -b {MAC} --char-write-cmd -a 0x004C -n 3C000001 2>&1'
)
time.sleep(15)
write_output = stdout.read().decode('utf-8', errors='replace')
write_errors = stderr.read().decode('utf-8', errors='replace')

print("Output:")
print(write_output)
if write_errors:
    print("Errors:", write_errors)

client.close()
