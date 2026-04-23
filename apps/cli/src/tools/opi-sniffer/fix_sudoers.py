#!/usr/bin/env python3
"""
fix_sudoers.py — Fix passwordless sudo on OrangePi
Run this ON the OrangePi via SSH with stdin script execution.
"""
import os
import subprocess

SUDOERS_CONTENT = "orangepi ALL=(ALL) NOPASSWD: /usr/bin/btmon, /usr/bin/pkill, /usr/bin/killall, /usr/bin/hciconfig\n"

def main():
    # Remove old files
    for f in ["/etc/sudoers.d/btmon", "/etc/sudoers.d/btmon-sniffer"]:
        if os.path.exists(f):
            subprocess.run(["sudo", "rm", "-f", f], check=False)
    
    # Write new sudoers file
    with open("/tmp/btmon_sudoers", "w") as f:
        f.write(SUDOERS_CONTENT)
    
    subprocess.run(["sudo", "cp", "/tmp/btmon_sudoers", "/etc/sudoers.d/btmon-sniffer"], check=True)
    subprocess.run(["sudo", "chmod", "440", "/etc/sudoers.d/btmon-sniffer"], check=True)
    
    # Verify
    result = subprocess.run(["sudo", "-n", "/usr/bin/pkill", "--help"], 
                          capture_output=True, text=True)
    if result.returncode == 0:
        print("SUCCESS: passwordless sudo works for pkill")
    else:
        print(f"FAILED: sudo -n pkill returned {result.returncode}")
        print(f"stderr: {result.stderr[:200]}")
        return 1
    
    return 0

if __name__ == "__main__":
    exit(main())
