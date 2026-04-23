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

# C code using L2CAP socket
c_code = f'''
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
#include <sys/socket.h>
#include <bluetooth/bluetooth.h>
#include <bluetooth/l2cap.h>

int main() {{
    // Create L2CAP socket
    int sock = socket(AF_BLUETOOTH, SOCK_SEQPACKET, BTPROTO_L2CAP);
    if (sock < 0) {{
        perror("socket");
        return 1;
    }}
    
    printf("L2CAP socket created: %d\\n", sock);
    
    // Connect to device's ATT channel (PSM = 0x001F for LE, or 4 for ATT)
    struct sockaddr_l2 addr;
    memset(&addr, 0, sizeof(addr));
    addr.l2_family = AF_BLUETOOTH;
    addr.l2_bdaddr_type = BDADDR_LE_RANDOM;
    str2ba("{MAC}", &addr.l2_bdaddr);
    addr.l2_cid = htobs(4);  // ATT CID = 4
    
    printf("Connecting to {MAC}...\\n");
    
    if (connect(sock, (struct sockaddr *)&addr, sizeof(addr)) < 0) {{
        perror("connect");
        close(sock);
        return 1;
    }}
    
    printf("Connected!\\n");
    
    // ATT Write Command: 0x52 handle(0x004C) value(0x3C000001)
    uint8_t att_pdu[] = {{0x52, 0x4C, 0x00, 0x3C, 0x00, 0x00, 0x01}};
    
    printf("Sending ATT Write Command: ");
    for (int i = 0; i < sizeof(att_pdu); i++) {{
        printf("%02X ", att_pdu[i]);
    }}
    printf("\\n");
    
    ssize_t sent = send(sock, att_pdu, sizeof(att_pdu), 0);
    if (sent < 0) {{
        perror("send");
        close(sock);
        return 1;
    }}
    
    printf("Sent %zd bytes\\n", sent);
    
    // Try to receive response (Write Command has no response, but let's see)
    uint8_t response[32];
    ssize_t received = recv(sock, response, sizeof(response), MSG_DONTWAIT);
    if (received > 0) {{
        printf("Received %zd bytes: ", received);
        for (int i = 0; i < received; i++) {{
            printf("%02X ", response[i]);
        }}
        printf("\\n");
    }}
    
    close(sock);
    return 0;
}}
'''

# Write and compile
print("\n=== Writing C code ===")
stdin, stdout, stderr = client.exec_command(f'cat > /tmp/l2cap_test.c << "EOF"\n{c_code}\nEOF\necho "Written"')
print(stdout.read().decode('utf-8', errors='replace'))

print("\n=== Compiling ===")
stdin, stdout, stderr = client.exec_command('cd /tmp && gcc -o l2cap_test l2cap_test.c -lbluetooth 2>&1')
compile_output = stdout.read().decode('utf-8', errors='replace')
compile_errors = stderr.read().decode('utf-8', errors='replace')

if compile_output or compile_errors:
    print("Compile output:", compile_output)
    print("Compile errors:", compile_errors)
else:
    print("Compiled successfully!")
    
    print("\n=== Running ===")
    stdin, stdout, stderr = client.exec_command('/tmp/l2cap_test 2>&1')
    time.sleep(5)
    run_output = stdout.read().decode('utf-8', errors='replace')
    run_errors = stderr.read().decode('utf-8', errors='replace')
    print(run_output)
    if run_errors:
        print("Errors:", run_errors)

client.close()
