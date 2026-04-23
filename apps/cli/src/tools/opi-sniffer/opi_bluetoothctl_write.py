import paramiko
import time
import sys
import io

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')

MAC = "FC:E3:27:DF:34:61"

client = paramiko.SSHClient()
client.set_missing_host_key_policy(paramiko.AutoAddPolicy())
client.connect('192.168.88.20', username='root', password='orangepi', timeout=10)

# Connect via bluetoothctl
print("=== Connecting ===")
stdin, stdout, stderr = client.exec_command(f'bluetoothctl connect {MAC} 2>&1')
time.sleep(8)
print(stdout.read().decode('utf-8', errors='replace'))

# Use gatt menu write command
# Syntax: write <data=xx xx ...> [offset] [type]
# type can be: command (for Write Command), request (for Write Request)
print("\n=== Writing to handle 0x004C ===")
print("Command: write 0x3C 0x00 0x00 0x01 0x00 0x4C command")

bt_script = f"""menu gatt
select-attribute 0x004C
write 0x3C 0x00 0x00 0x01 command
back
quit
"""

stdin, stdout, stderr = client.exec_command(f'cat > /tmp/bt_write.txt << "EOF"\n{bt_script}\nEOF\n')

stdin, stdout, stderr = client.exec_command(f'bluetoothctl < /tmp/bt_write.txt 2>&1')
time.sleep(10)
write_output = stdout.read().decode('utf-8', errors='replace')

print("Output:")
for line in write_output.split('\n'):
    print(line)
    if any(x in line.lower() for x in ['004c', 'error', 'success', 'write', 'command', 'failed']):
        print(f">>> {line}")

# Also try with select-attribute by path
print("\n=== Alternative: select-attribute by path ===")
# First list attributes to find the path
bt_script2 = f"""menu gatt
list-attributes
back
quit
"""
stdin, stdout, stderr = client.exec_command(f'cat > /tmp/bt_list.txt << "EOF"\n{bt_script2}\nEOF\n')
stdin, stdout, stderr = client.exec_command(f'bluetoothctl < /tmp/bt_list.txt 2>&1')
time.sleep(8)
list_output = stdout.read().decode('utf-8', errors='replace')

# Find any attribute with 004C
for line in list_output.split('\n'):
    if '004c' in line.lower():
        print(f"FOUND 004C: {line}")

client.close()
