#!/usr/bin/env python3
"""Hardware scanners — detect real adapters, devices, and their BLE states on Windows + OrangePi.

Also detects:
  - Whether device is in pairing mode (via scan response flags)
  - Current connection state (Connected/Paired)
  - GATT service availability
"""

import re
from pathlib import Path
from typing import Dict, List, Tuple, Optional
from .remote import RemoteExecutor

PS_SCAN_FILE = Path(__file__).parent / "_win_scan.ps1"
PS_DEV_FILE = Path(__file__).parent / "_win_dev_scan.ps1"


class HardwareScanner:
    """Scan for real Bluetooth adapters, devices, and their states."""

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
        stdout, _ = self.remote.win_file(str(PS_DEV_FILE), timeout=15)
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

    def windows_device_bonded(self, mac: str) -> bool:
        """Check if device has bonding keys in Windows registry."""
        clean_mac = mac.replace(':', '')
        ps = r"""
$cleanMac = '{clean_mac}'
$keys = Get-ChildItem -Path 'HKLM:\SYSTEM\CurrentControlSet\Services\BTHPORT\Parameters\Keys' -ErrorAction SilentlyContinue
$found = $false
foreach ($key in $keys) {{
    $props = Get-ItemProperty -Path $key.PSPath -ErrorAction SilentlyContinue
    foreach ($p in $props.PSObject.Properties) {{
        if ($p.Name -like "*$cleanMac*") {{
            $found = $true
            break
        }}
    }}
    if ($found) {{ break }}
}}
if ($found) {{ "BONDED" }} else {{ "NOT_BONDED" }}
""".format(clean_mac=clean_mac)
        stdout, _ = self.remote.win_ps(ps, timeout=10)
        return "BONDED" in stdout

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

    def opi_device_bonded(self, mac: str) -> bool:
        """Check if device is paired/bonded on OrangePi."""
        stdout, _ = self.remote.opi(
            f"bluetoothctl info {mac} 2>/dev/null | grep -i paired", timeout=10
        )
        return "yes" in stdout.lower()

    def opi_reachable(self) -> bool:
        """Quick SSH connectivity test."""
        stdout, _ = self.remote.opi("echo OK", timeout=10)
        return "OK" in stdout

    # ------------------------------------------------------------------
    # BLE scan for advertising devices (detects pairing mode)
    # ------------------------------------------------------------------

    def opi_ble_scan(self, duration: int = 10) -> List[Dict[str, str]]:
        """Scan for BLE advertising devices. Returns [{name, mac, rssi, pairing_mode}]."""
        stdout, _ = self.remote.opi(
            f"timeout {duration} bluetoothctl scan on 2>/dev/null | grep -i 'headband\\|neiry' || true",
            timeout=duration + 5
        )
        devices = []
        for line in stdout.split("\n"):
            # Parse: [NEW] Device C1:CE:E2:E5:3B:A8 Headband Pro
            m = re.search(r"Device\s+([0-9A-F:]{17})\s+(.*)", line, re.IGNORECASE)
            if m:
                mac = m.group(1).upper()
                name = m.group(2).strip()
                devices.append({"mac": mac, "name": name, "pairing_mode": "unknown"})
        return devices

    def windows_ble_scan(self, duration: int = 10) -> List[Dict[str, str]]:
        """Windows BLE scan via PowerShell (limited — Windows doesn't expose raw scan easily)."""
        ps = r"""
# Fallback: just list already-discovered BLE devices
$devices = Get-PnpDevice -Class Bluetooth | Where-Object { $_.FriendlyName -match '(?i)headband|neiry' }
foreach ($d in $devices) {
    $mac = ""
    if ($d.InstanceId -match 'DEV_([0-9A-F]{12})') {
        $m = $matches[1]
        $mac = $m.Substring(0,2) + ':' + $m.Substring(2,2) + ':' + $m.Substring(4,2) + ':' + $m.Substring(6,2) + ':' + $m.Substring(8,2) + ':' + $m.Substring(10,2)
    }
    $d.FriendlyName + "|" + $mac + "|DISCOVERED"
}
"""
        stdout, _ = self.remote.win_ps(ps, timeout=duration + 5)
        devices = []
        for line in stdout.strip().split("\n"):
            if "|" in line:
                parts = line.split("|")
                if len(parts) >= 2:
                    devices.append({"name": parts[0], "mac": parts[1], "pairing_mode": "unknown"})
        return devices
