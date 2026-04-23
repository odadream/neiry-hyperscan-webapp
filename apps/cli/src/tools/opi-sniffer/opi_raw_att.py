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

# Get connection handle
print("\n=== Getting connection handle ===")
stdin, stdout, stderr = client.exec_command('hcitool con 2>&1')
con_output = stdout.read().decode('utf-8', errors='replace')
print(con_output)

# Parse connection handle
con_handle = None
for line in con_output.split('\n'):
    if 'handle' in line.lower() and mac.replace(':', '') in line.lower():
        # Format: "\t< ACL FC:E3:27:DF:34:61 handle 64 state 1 lm SLAVE AUTH ENCRYPT"
        parts = line.split()
        for i, part in enumerate(parts):
            if part == 'handle':
                con_handle = int(parts[i+1])
                break

if con_handle is None:
    # Try to find any connection
    for line in con_output.split('\n'):
        if 'handle' in line.lower():
            print(f"Found connection line: {line}")
            parts = line.split()
            for i, part in enumerate(parts):
                if part == 'handle':
                    try:
                        con_handle = int(parts[i+1])
                        print(f"Using handle: {con_handle} (0x{con_handle:04X})")
                    except:
                        pass
                    break

if con_handle:
    print(f"\nConnection handle: {con_handle} (0x{con_handle:04X})")
    
    # Build ATT Write Command
    # HCI ACL Data Packet:
    # - Handle: 0x0040 (bits 0-11) + PB=00 (bits 12-13) + BC=00 (bits 14-15)
    # - For handle 64: 0x0040 -> 0x40 0x00
    # ATT Write Command:
    # - Opcode: 0x52
    # - Handle: 0x004C (LE: 4C 00)
    # - Value: 3C 00 00 01
    
    handle_le = con_handle & 0x0FFF
    hci_handle = handle_le | 0x0000  # PB=00, BC=00
    hci_handle_bytes = hci_handle.to_bytes(2, 'little')
    
    # ATT PDU: Write Command (0x52) + Handle (2 bytes LE) + Value (4 bytes)
    att_pdu = bytes([0x52, 0x4C, 0x00, 0x3C, 0x00, 0x00, 0x01])
    
    # ACL Data Packet: Handle (2) + Length (2) + Data
    acl_length = len(att_pdu)
    acl_packet = hci_handle_bytes + acl_length.to_bytes(2, 'little') + att_pdu
    
    print(f"HCI ACL packet ({len(acl_packet)} bytes): {acl_packet.hex()}")
    
    # Send via hcitool cmd
    # HCI Command: 0x01 0x0000 (no, this is ACL data, not HCI command)
    # Need to use raw socket or btmgmt
    
    print("\n=== Trying to send via Python sockets ===")
    py_script = f'''
import socket
import struct

# Create HCI socket
sock = socket.socket(socket.AF_BLUETOOTH, socket.SOCK_RAW, socket.BTPROTO_HCI)
sock.bind((0,))  # hci0

# Enable HCI_CHANNEL_RAW
# Actually, for ACL data we need HCI_CHANNEL_USER or raw ACL

# Build ACL packet
handle = {con_handle}
hci_handle = (handle & 0x0FFF) | 0x0000
handle_bytes = struct.pack('<H', hci_handle)

# ATT Write Command to 0x004C with value 0x3C000001
att_data = bytes([0x52, 0x4C, 0x00, 0x3C, 0x00, 0x00, 0x01])
length = len(att_data)
length_bytes = struct.pack('<H', length)

acl_packet = handle_bytes + length_bytes + att_data
print(f"Sending ACL packet: {{acl_packet.hex()}}")

# Send ACL data - this requires HCI_CHANNEL_RAW (1)
try:
    # For Python, we can use HCI filter to send ACL
    # But this is complex...
    print("Raw HCI socket access requires specific permissions")
except Exception as e:
    print(f"Error: {{e}}")
'''
    stdin, stdout, stderr = client.exec_command(f'python3 -c "{py_script}" 2>&1')
    time.sleep(3)
    print(stdout.read().decode('utf-8', errors='replace'))

else:
    print("No connection handle found!")

client.close()
