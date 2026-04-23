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

# C code using raw socket with HCI_CHANNEL_RAW
c_code = f'''
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
#include <sys/socket.h>
#include <sys/ioctl.h>
#include <bluetooth/bluetooth.h>
#include <bluetooth/hci.h>
#include <bluetooth/hci_lib.h>

int main() {{
    // Create HCI raw socket
    int sock = socket(AF_BLUETOOTH, SOCK_RAW | SOCK_CLOEXEC, BTPROTO_HCI);
    if (sock < 0) {{
        perror("socket");
        return 1;
    }}
    
    printf("Socket created: %d\\n", sock);
    
    // Bind to hci1 with HCI_CHANNEL_RAW
    struct sockaddr_hci addr;
    memset(&addr, 0, sizeof(addr));
    addr.hci_family = AF_BLUETOOTH;
    addr.hci_dev = 1;  // hci1
    addr.hci_channel = HCI_CHANNEL_RAW;
    
    if (bind(sock, (struct sockaddr *)&addr, sizeof(addr)) < 0) {{
        perror("bind");
        close(sock);
        return 1;
    }}
    
    printf("Bound to hci1\\n");
    
    // ATT Write Command: 0x52 handle(0x004C) value(0x3C000001)
    uint8_t att_pdu[] = {{0x52, 0x4C, 0x00, 0x3C, 0x00, 0x00, 0x01}};
    uint16_t length = sizeof(att_pdu);
    
    // Build HCI ACL Data Packet
    // Handle (12 bits) + PB (2 bits) + BC (2 bits)
    uint16_t hci_handle = ({CON_HANDLE} & 0x0FFF);  // PB=00, BC=00
    
    uint8_t acl_packet[32];
    acl_packet[0] = hci_handle & 0xFF;
    acl_packet[1] = (hci_handle >> 8) & 0xFF;
    acl_packet[2] = length & 0xFF;
    acl_packet[3] = (length >> 8) & 0xFF;
    memcpy(acl_packet + 4, att_pdu, length);
    
    int total_len = 4 + length;
    printf("ACL packet (%d bytes): ", total_len);
    for (int i = 0; i < total_len; i++) {{
        printf("%02X ", acl_packet[i]);
    }}
    printf("\\n");
    
    // Send
    ssize_t sent = send(sock, acl_packet, total_len, 0);
    if (sent < 0) {{
        perror("send");
        close(sock);
        return 1;
    }}
    
    printf("Sent %zd bytes\\n", sent);
    
    close(sock);
    return 0;
}}
'''

# Write and compile
print("\n=== Writing C code ===")
stdin, stdout, stderr = client.exec_command(f'cat > /tmp/raw_sock.c << "EOF"\n{c_code}\nEOF\necho "Written"')
print(stdout.read().decode('utf-8', errors='replace'))

print("\n=== Compiling ===")
stdin, stdout, stderr = client.exec_command('cd /tmp && gcc -o raw_sock raw_sock.c -lbluetooth 2>&1')
compile_output = stdout.read().decode('utf-8', errors='replace')
compile_errors = stderr.read().decode('utf-8', errors='replace')

if compile_output or compile_errors:
    print("Compile output:", compile_output)
    print("Compile errors:", compile_errors)
else:
    print("Compiled successfully!")
    
    print("\n=== Running ===")
    stdin, stdout, stderr = client.exec_command('/tmp/raw_sock 2>&1')
    time.sleep(3)
    run_output = stdout.read().decode('utf-8', errors='replace')
    run_errors = stderr.read().decode('utf-8', errors='replace')
    print(run_output)
    if run_errors:
        print("Errors:", run_errors)

client.close()
