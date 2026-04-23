#!/usr/bin/env python3
"""SSH remote execution on OrangePi + PowerShell on Windows."""

import subprocess
from typing import Tuple


class RemoteExecutor:
    """Run commands on OrangePi via SSH or Windows via PowerShell."""

    def __init__(self, opi_host: str, opi_user: str, ssh_timeout: int = 5, cmd_timeout: int = 30):
        self.opi_host = opi_host
        self.opi_user = opi_user
        self.ssh_timeout = ssh_timeout
        self.cmd_timeout = cmd_timeout

    def opi(self, cmd: str, timeout: int = None) -> Tuple[str, str]:
        timeout = timeout or self.cmd_timeout
        ssh_cmd = [
            "ssh", "-o", "StrictHostKeyChecking=no",
            "-o", f"ConnectTimeout={self.ssh_timeout}",
            f"{self.opi_user}@{self.opi_host}", cmd,
        ]
        try:
            result = subprocess.run(
                ssh_cmd, capture_output=True, text=True, timeout=timeout,
                encoding="utf-8", errors="replace",
            )
            return result.stdout, result.stderr
        except subprocess.TimeoutExpired:
            return "", "SSH timeout"
        except FileNotFoundError:
            return "", "SSH not found"

    def win_ps(self, script: str, timeout: int = 15) -> Tuple[str, str]:
        try:
            result = subprocess.run(
                ["powershell", "-Command", script],
                capture_output=True, text=True, timeout=timeout,
            )
            return result.stdout, result.stderr
        except Exception as e:
            return "", str(e)

    def win_file(self, path: str, timeout: int = 15) -> Tuple[str, str]:
        """Run a PowerShell script file."""
        try:
            result = subprocess.run(
                ["powershell", "-File", path],
                capture_output=True, text=True, timeout=timeout,
            )
            return result.stdout, result.stderr
        except Exception as e:
            return "", str(e)

    def win_ps_file(self, path: str, args: str = "", timeout: int = 15) -> Tuple[str, str]:
        """Run a PowerShell script file with arguments."""
        try:
            cmd = ["powershell", "-File", path]
            if args:
                cmd.extend(args.split())
            result = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout)
            return result.stdout, result.stderr
        except Exception as e:
            return "", str(e)

    def opi_ble_disconnect(self, mac: str) -> bool:
        cmds = f"""
echo -e "disconnect {mac}\nquit" | bluetoothctl 2>/dev/null
sleep 1
echo -e "remove {mac}\nquit" | bluetoothctl 2>/dev/null
"""
        self.opi(cmds, timeout=15)
        self.opi(f"pkill -f 'gatttool.*{mac}' 2>/dev/null; pkill -f 'bluetoothctl' 2>/dev/null", timeout=5)
        return True

    def opi_ble_pair(self, mac: str, hci: str = "hci1") -> bool:
        cmds = f"""
hciconfig {hci} up
bluetoothctl remove {mac} 2>/dev/null
sleep 1
echo -e "scan on\n" | timeout 10 bluetoothctl > /tmp/bt_scan.log 2>&1 &
SCAN_PID=$!
sleep 5
echo -e "pair {mac}\nconnect {mac}\ntrust {mac}\nquit" | bluetoothctl
sleep 2
kill $SCAN_PID 2>/dev/null
bluetoothctl info {mac} | grep -E "Connected|Paired"
"""
        stdout, _ = self.opi(cmds, timeout=30)
        return "Paired: yes" in stdout or "Connected: yes" in stdout

    def win_ble_disconnect(self, mac: str) -> bool:
        from pathlib import Path
        ps_file = Path(__file__).parent / "_win_disconnect.ps1"
        self.win_ps_file(str(ps_file), f"-mac '{mac}'", timeout=15)
        return True

    def win_ble_pair(self, mac: str) -> bool:
        print(f"  [WIN] To pair with Windows:")
        print(f"        1. Put headband in pairing mode (long press button)")
        print(f"        2. Go to Windows Settings -> Bluetooth -> Add device")
        print(f"        3. Select 'Headband' ({mac})")
        print(f"        4. Wait for connection")
        return True
