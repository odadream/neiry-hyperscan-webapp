#!/usr/bin/env python3
"""Hardware scanners — detect real adapters and devices on Windows + OrangePi."""

import re
from pathlib import Path
from typing import Dict, List, Tuple
from .remote import RemoteExecutor

PS_SCAN_FILE = Path(__file__).parent / "_win_scan.ps1"


class HardwareScanner:
    """Scan for real Bluetooth adapters and devices."""

    def __init__(self, remote: RemoteExecutor):
        self.remote = remote

    # ------------------------------------------------------------------
    # Windows
    # ------------------------------------------------------------------

    def windows_adapters(self) -> Dict[str, Dict[str, str]]:
        """Return {adapter_name: {vidpid, status}} for detected BT adapters."""
        stdout, _ = self.remote.win_file(str(PS_SCAN_FILE), timeout=15)
        adapters = {}
        for line in stdout.strip().split("\n"):
            if "|" in line:
                parts = line.split("|")
                if len(parts) >= 3:
                    adapters[parts[0]] = {"status": parts[1], "vidpid": parts[2]}
        return adapters

    def windows_devices(self) -> List[Tuple[str, str]]:
        """Return [(name, mac)] for detected Headband/Neiry devices."""
        ps = """
$devices = Get-PnpDevice -Class Bluetooth | Where-Object {
    $_.FriendlyName -match '(?i)headband|neiry'
} | Select-Object FriendlyName, InstanceId
foreach ($d in $devices) {
    $mac = ""
    if ($d.InstanceId -match 'DEV_([0-9A-F]{12})') {
        $m = $matches[1]
        $mac = $m.Substring(0,2) + ':' + $m.Substring(2,2) + ':' + $m.Substring(4,2) + ':' +
               $m.Substring(6,2) + ':' + $m.Substring(8,2) + ':' + $m.Substring(10,2)
    }
    $d.FriendlyName + "|" + $mac
}
"""
        stdout, _ = self.remote.win_ps(ps, timeout=15)
        devices = []
        for line in stdout.strip().split("\n"):
            if "|" in line:
                parts = line.split("|")
                if len(parts) >= 2 and parts[1]:
                    devices.append((parts[0], parts[1]))
        return devices

    def windows_device_connected(self, mac: str) -> bool:
        """Check if device is present in Windows PnP."""
        ps = f"""
$dev = Get-PnpDevice | Where-Object {{
    $_.InstanceId -like '*{mac.replace(':', '')}*' -or
    $_.FriendlyName -like '*Headband*'
}} | Select-Object -First 1
if ($dev) {{ "FOUND" }} else {{ "NOTFOUND" }}
"""
        stdout, _ = self.remote.win_ps(ps, timeout=10)
        return "FOUND" in stdout

    # ------------------------------------------------------------------
    # OrangePi
    # ------------------------------------------------------------------

    def opi_adapters(self) -> Dict[str, str]:
        """Return {hci: mac} for detected adapters."""
        stdout, _ = self.remote.opi("hciconfig -a | grep -E 'hci[0-9]|BD Address'", timeout=15)
        adapters = {}
        current_hci = None
        for line in stdout.split("\n"):
            m = re.search(r"^(hci\d+):", line)
            if m:
                current_hci = m.group(1)
            m = re.search(r"BD Address:\s+([0-9A-F:]{17})", line)
            if m and current_hci:
                adapters[current_hci] = m.group(1).upper()
                current_hci = None
        return adapters

    def opi_device_connected(self, mac: str) -> bool:
        """Check if device is connected on OrangePi."""
        stdout, _ = self.remote.opi(
            f"bluetoothctl info {mac} 2>/dev/null | grep -i connected", timeout=10
        )
        return "yes" in stdout.lower()

    def opi_reachable(self) -> bool:
        """Quick SSH connectivity test."""
        stdout, _ = self.remote.opi("echo OK", timeout=10)
        return "OK" in stdout
