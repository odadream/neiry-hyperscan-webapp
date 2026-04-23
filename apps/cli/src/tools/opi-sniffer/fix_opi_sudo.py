#!/usr/bin/env python3
"""
fix_opi_sudo.py — Configure passwordless sudo on OrangePi for btmon tools
"""
import subprocess
import sys

OPI_HOST = "orangepi@192.168.88.20"
SSH_OPTS = "-o StrictHostKeyChecking=no -o UserKnownHostsFile=NUL"


def ssh(cmd: str) -> str:
    return subprocess.run(
        f"ssh {SSH_OPTS} {OPI_HOST} '{cmd}'",
        shell=True, capture_output=True, text=True, timeout=15
    ).stdout.strip()


def main():
    print("[FIX] Checking current sudoers...")
    out = ssh("cat /etc/sudoers.d/btmon 2>/dev/null || echo 'NONE'")
    print(f"  Current: {out}")

    # Write new sudoers via tee
    sudoers_line = 'orangepi ALL=(ALL) NOPASSWD: /usr/bin/btmon, /usr/bin/pkill, /usr/bin/killall, /usr/bin/hciconfig'
    ssh(f"echo '{sudoers_line}' | sudo tee /etc/sudoers.d/btmon >/dev/null && sudo chmod 440 /etc/sudoers.d/btmon")

    # Verify
    out2 = ssh("cat /etc/sudoers.d/btmon")
    print(f"  Updated: {out2}")

    # Test
    test = ssh("sudo -n pkill --help 2>&1 | head -1")
    if "password" in test.lower():
        print("[FAIL] pkill still requires password")
        sys.exit(1)

    print("[OK] Passwordless sudo configured for btmon, pkill, killall, hciconfig")


if __name__ == "__main__":
    main()
