#!/usr/bin/env python3
"""Analyze btmon pcap file for ATT Write Commands."""
import subprocess
import re

# Run btmon and capture output
result = subprocess.run(
    ["btmon", "-r", "/tmp/btmon_capture.pcap"],
    capture_output=True,
    text=True
)

lines = result.stdout.split('\n')  # btmon outputs to stdout

print("="*70)
print("ATT Write Commands found in capture:")
print("="*70)

in_write = False
write_lines = []
for line in lines:
    if "ATT Write Command" in line:
        in_write = True
        write_lines = [line]
    elif in_write:
        write_lines.append(line)
        # Stop after we get the data bytes
        if re.match(r'\s+[0-9a-f]{2}(\s+[0-9a-f]{2})+', line):
            print('\n'.join(write_lines))
            print()
            in_write = False
            write_lines = []
        # Or stop at empty line
        elif not line.strip():
            if write_lines:
                print('\n'.join(write_lines))
                print()
            in_write = False
            write_lines = []

print("="*70)
print("All ACL Data packets:")
print("="*70)

for i, line in enumerate(lines):
    if "ACL Data" in line and "0x001c" in line.lower():
        print(f"Line {i}: {line}")
        for j in range(i+1, min(i+10, len(lines))):
            print(f"  {lines[j]}")
        print()
