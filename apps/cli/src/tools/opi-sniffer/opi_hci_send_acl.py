import paramiko
import time
import sys
import io

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')

MAC = "FC:E3:27:DF:34:61"
CON_HANDLE = 16

client = paramiko.SSHClient()
client.set_missing_host_key_policy(paramiko.AutoAddPolicy())
client.connect('192.168.88.20', username='root', password='orangepi', timeout=10)

# Ensure connected
print("=== Checking connection ===")
stdin, stdout, stderr = client.exec_command(f'bluetoothctl info {MAC} 2>&1 | grep Connected')
print(stdout.read().decode('utf-8', errors='replace'))

# C code using hci_send_acl or direct socket with proper address
c_code = f'''
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
#include <sys/socket.h>
#include <bluetooth/bluetooth.h>
#include <bluetooth/hci.h>
#include <bluetooth/hci_lib.h>

int main() {{
    int dd = hci_open_dev(1);  // hci1
    if (dd < 0) {{
        perror("hci_open_dev");
        return 1;
    }}
    
    printf("Device opened: %d\\n", dd);
    
    // ATT Write Command: 0x52 handle(0x004C) value(0x3C000001)
    uint8_t att_pdu[] = {{0x52, 0x4C, 0x00, 0x3C, 0x00, 0x00, 0x01}};
    uint16_t length = sizeof(att_pdu);
    
    printf("ATT PDU (%d bytes): ", length);
    for (int i = 0; i < length; i++) {{
        printf("%02X ", att_pdu[i]);
    }}
    printf("\\n");
    
    // Try hci_send_acl
    int result = hci_send_acl(dd, {CON_HANDLE}, att_pdu, length, 0);
    if (result < 0) {{
        perror("hci_send_acl");
        hci_close_dev(dd);
        return 1;
    }}
    
    printf("hci_send_acl returned: %d\\n", result);
    
    hci_close_dev(dd);
    return 0;
}}
'''

# Write and compile
print("\n=== Writing C code ===")
stdin, stdout, stderr = client.exec_command(f'cat > /tmp/send_acl.c << "EOF"\n{c_code}\nEOF\necho "Written"')
print(stdout.read().decode('utf-8', errors='replace'))

print("\n=== Compiling ===")
stdin, stdout, stderr = client.exec_command('cd /tmp && gcc -o send_acl send_acl.c -lbluetooth 2>&1')
compile_output = stdout.read().decode('utf-8', errors='replace')
compile_errors = stderr.read().decode('utf-8', errors='replace')

if compile_output or compile_errors:
    print("Compile output:", compile_output)
    print("Compile errors:", compile_errors)
else:
    print("Compiled successfully!")
    
    print("\n=== Running ===")
    stdin, stdout, stderr = client.exec_command('/tmp/send_acl 2>&1')
    time.sleep(3)
    run_output = stdout.read().decode('utf-8', errors='replace')
    run_errors = stderr.read().decode('utf-8', errors='replace')
    print(run_output)
    if run_errors:
        print("Errors:", run_errors)

client.close()
