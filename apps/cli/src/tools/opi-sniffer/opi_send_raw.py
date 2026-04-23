import paramiko
import time
import sys
import io

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')

MAC = "FC:E3:27:DF:34:61"
CON_HANDLE = 16  # From hcitool con output

client = paramiko.SSHClient()
client.set_missing_host_key_policy(paramiko.AutoAddPolicy())
client.connect('192.168.88.20', username='root', password='orangepi', timeout=10)

# Ensure connected
print("=== Checking connection ===")
stdin, stdout, stderr = client.exec_command(f'bluetoothctl info {MAC} 2>&1 | grep Connected')
print(stdout.read().decode('utf-8', errors='replace'))

# Method 1: Use Python with raw HCI socket
print("\n=== Method 1: Python raw HCI socket ===")
py_script = f'''
import socket
import struct
import os

# ATT Write Command to handle 0x004C with value 0x3C000001
# ATT PDU: Opcode (1) + Handle (2 LE) + Value (4)
# 0x52 = Write Command
# 0x4C 0x00 = Handle 0x004C (LE)
# 0x3C 0x00 0x00 0x01 = Value 0x3C000001 (LE)

att_pdu = bytes([0x52, 0x4C, 0x00, 0x3C, 0x00, 0x00, 0x01])
print(f"ATT PDU: {{att_pdu.hex()}}")

# HCI ACL Data Packet header
# Connection Handle (12 bits) + PB Flag (2 bits) + BC Flag (2 bits)
# handle = 16 = 0x0010
# PB = 00 (First non-automatically-flushable packet)
# BC = 00 (Point-to-point)
# Combined: 0x0010 | 0x0000 = 0x0010 -> bytes: 10 00

handle = {CON_HANDLE}
hci_handle = (handle & 0x0FFF)  # PB=00, BC=00
handle_bytes = struct.pack('<H', hci_handle)

# Data Total Length
length = len(att_pdu)
length_bytes = struct.pack('<H', length)

# Full ACL packet
acl_packet = handle_bytes + length_bytes + att_pdu
print(f"ACL packet: {{acl_packet.hex()}}")

# Try to send via HCI socket
try:
    # HCI_CHANNEL_RAW = 0, HCI_CHANNEL_USER = 1
    # For ACL data, we need to use the HCI device directly
    sock = socket.socket(socket.AF_BLUETOOTH, socket.SOCK_RAW, socket.BTPROTO_HCI)
    # Bind to hci1 (index 1)
    sock.bind((1,))
    
    # Send ACL data
    bytes_sent = sock.send(acl_packet)
    print(f"Sent {{bytes_sent}} bytes")
    sock.close()
    print("Success!")
except PermissionError as e:
    print(f"Permission denied: {{e}}")
except Exception as e:
    print(f"Error: {{type(e).__name__}}: {{e}}")
'''

stdin, stdout, stderr = client.exec_command(f'python3 -c "{py_script}" 2>&1')
time.sleep(5)
print(stdout.read().decode('utf-8', errors='replace'))

# Method 2: Use C program with raw socket
print("\n=== Method 2: C program ===")
c_code = '''
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
#include <sys/socket.h>
#include <bluetooth/bluetooth.h>
#include <bluetooth/hci.h>
#include <bluetooth/hci_lib.h>

int main() {
    int dd = hci_open_dev(1);  // hci1
    if (dd < 0) {
        perror("hci_open_dev");
        return 1;
    }
    
    // ATT Write Command: 0x52 handle(0x004C) value(0x3C000001)
    uint8_t att_pdu[] = {0x52, 0x4C, 0x00, 0x3C, 0x00, 0x00, 0x01};
    
    // Build HCI ACL packet
    uint16_t handle = 16;  // Connection handle
    uint16_t hci_handle = (handle & 0x0FFF);  // PB=00, BC=00
    uint16_t length = sizeof(att_pdu);
    
    uint8_t acl_packet[32];
    acl_packet[0] = hci_handle & 0xFF;
    acl_packet[1] = (hci_handle >> 8) & 0xFF;
    acl_packet[2] = length & 0xFF;
    acl_packet[3] = (length >> 8) & 0xFF;
    memcpy(acl_packet + 4, att_pdu, length);
    
    printf("ACL packet: ");
    for (int i = 0; i < 4 + length; i++) {
        printf("%02X ", acl_packet[i]);
    }
    printf("\\n");
    
    // Send via raw socket
    struct sockaddr_hci addr;
    int sock = socket(AF_BLUETOOTH, SOCK_RAW, BTPROTO_HCI);
    if (sock < 0) {
        perror("socket");
        hci_close_dev(dd);
        return 1;
    }
    
    memset(&addr, 0, sizeof(addr));
    addr.hci_family = AF_BLUETOOTH;
    addr.hci_dev = 1;  // hci1
    addr.hci_channel = HCI_CHANNEL_RAW;
    
    if (bind(sock, (struct sockaddr *)&addr, sizeof(addr)) < 0) {
        perror("bind");
        close(sock);
        hci_close_dev(dd);
        return 1;
    }
    
    ssize_t sent = write(sock, acl_packet, 4 + length);
    printf("Sent %zd bytes\\n", sent);
    
    close(sock);
    hci_close_dev(dd);
    return 0;
}
'''

stdin, stdout, stderr = client.exec_command(f'cat > /tmp/send_att.c << "EOF"\n{c_code}\nEOF\n')
stdin, stdout, stderr = client.exec_command('cd /tmp && gcc -o send_att send_att.c -lbluetooth 2>&1')
compile_output = stdout.read().decode('utf-8', errors='replace')
compile_errors = stderr.read().decode('utf-8', errors='replace')

if compile_output or compile_errors:
    print("Compile output:", compile_output)
    print("Compile errors:", compile_errors)
else:
    print("Compiled successfully")
    stdin, stdout, stderr = client.exec_command('/tmp/send_att 2>&1')
    time.sleep(3)
    print(stdout.read().decode('utf-8', errors='replace'))

client.close()
