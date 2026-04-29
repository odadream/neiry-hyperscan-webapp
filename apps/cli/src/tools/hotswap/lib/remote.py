#!/usr/bin/env python3
"""SSH remote execution on OrangePi + PowerShell on Windows.

Bonding management:
  - remove_bonding: delete keys from OS so device can pair elsewhere
  - verify_services: check GATT services are accessible after connect
  - prompt_pairing_mode: interactive helper for operator
"""

import json
import subprocess
import time
from typing import Tuple, Optional, List, Dict, Any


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

    # ------------------------------------------------------------------
    # Bonding removal (critical for cross-platform switch)
    # ------------------------------------------------------------------

    def opi_ble_remove_bonding(self, mac: str, hci: str = "hci1") -> bool:
        """Remove bonding keys from OrangePi so device can pair elsewhere."""
        cmds = f"""
hciconfig {hci} up
echo -e "remove {mac}\nquit" | bluetoothctl 2>/dev/null
sleep 1
bluetoothctl info {mac} 2>/dev/null | grep -i paired || echo "REMOVED"
"""
        stdout, _ = self.opi(cmds, timeout=15)
        return "REMOVED" in stdout or "Paired: no" in stdout

    def win_ble_remove_bonding(self, mac: str) -> bool:
        """Remove device from Windows paired devices."""
        from pathlib import Path
        ps_file = Path(__file__).parent / "_win_remove_bonding.ps1"
        stdout, _ = self.win_ps_file(str(ps_file), f"-mac '{mac}'", timeout=15)
        return "REMOVED" in stdout or "NOTFOUND" in stdout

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

    # ------------------------------------------------------------------
    # Service verification
    # ------------------------------------------------------------------

    def opi_ble_verify_services(self, mac: str, hci: str = "hci1") -> Tuple[bool, str]:
        """Check if GATT services are accessible after pairing."""
        cmds = f"""
hciconfig {hci} up
# Try to read primary services via gatttool
gatttool -b {mac} --primary 2>/dev/null | head -5
"""
        stdout, stderr = self.opi(cmds, timeout=15)
        has_services = len(stdout.strip().split("\n")) >= 2 and "handle" in stdout.lower()
        return has_services, stdout

    def win_ble_verify_services(self, mac: str) -> Tuple[bool, str]:
        """Check if Windows sees GATT services for the device."""
        ps = f"""
$dev = Get-PnpDevice -Class Bluetooth | Where-Object {{
    $_.FriendlyName -like '*Headband*' -or
    $_.InstanceId -like '*{mac.replace(':', '')}*'
}} | Select-Object -First 1
if ($dev) {{
    $children = Get-PnpDeviceProperty -InstanceId $dev.InstanceId | Where-Object {{ $_.KeyName -like '*Service*' }}
    if ($children) {{ "HAS_SERVICES" }} else {{ "NO_SERVICES" }}
}} else {{
    "NOTFOUND"
}}
"""
        stdout, _ = self.win_ps(ps, timeout=10)
        has_services = "HAS_SERVICES" in stdout
        return has_services, stdout

    # ------------------------------------------------------------------
    # Interactive helpers
    # ------------------------------------------------------------------

    @staticmethod
    def prompt_pairing_mode() -> bool:
        """Interactive prompt for operator to put device in pairing mode."""
        print("\n" + "=" * 60)
        print("  PAIRING MODE REQUIRED")
        print("=" * 60)
        print("""
  The device must be put in PAIRING MODE to bond with a new adapter.

  Steps:
    1. Make sure device is ON (short press button, LED blinks 1/sec)
    2. HOLD the triangular power button for ~5 seconds
    3. Watch the LED — it should start blinking FAST (4 times/sec)
    4. Release the button — device is now in pairing mode

  The pairing mode lasts ~30-60 seconds.
""")
        while True:
            resp = input("  Is the LED blinking FAST (4x/sec)? [yes/no/retry]: ").strip().lower()
            if resp in ("yes", "y"):
                return True
            if resp in ("no", "n"):
                print("  Please try again. Make sure to hold the button for 5+ seconds.")
                continue
            if resp in ("retry", "r"):
                print("  Please hold the button again until LED blinks fast.")
                continue
            print("  Please answer 'yes', 'no', or 'retry'.")

    # ------------------------------------------------------------------
    # ESP32 bridge (direct serial JSONL)
    # ------------------------------------------------------------------

    @staticmethod
    def _esp32_serial_cmd(port: str, cmd: Dict[str, Any], timeout: float = 3.0) -> List[Dict[str, Any]]:
        """Send a JSONL command to ESP32 firmware and collect responses."""
        import serial  # pyserial
        ser = serial.Serial(port, 115200, timeout=0.3)
        try:
            line = json.dumps(cmd) + "\n"
            ser.write(line.encode())
            time.sleep(0.2)
            responses = []
            deadline = time.time() + timeout
            while time.time() < deadline:
                raw = ser.readline()
                if not raw:
                    continue
                try:
                    responses.append(json.loads(raw.decode().strip()))
                except Exception:
                    pass
            return responses
        finally:
            ser.close()

    def esp32_ble_disconnect(self, mac: str, port: str = "COM4") -> bool:
        self._esp32_serial_cmd(port, {"id": "hs-disc", "type": "device.disconnect", "deviceMac": mac})
        self._esp32_serial_cmd(port, {"id": "hs-stop", "type": "scan.stop"})
        return True

    def esp32_ble_remove_bonding(self, mac: str, port: str = "COM4") -> bool:
        self._esp32_serial_cmd(port, {"id": "hs-clear", "type": "bond.clear"})
        time.sleep(1)
        return True

    def esp32_ble_pair(self, mac: str, port: str = "COM4") -> bool:
        """Trigger ESP32 scan + connect. Does NOT handle pairing mode — caller must ensure it."""
        self._esp32_serial_cmd(port, {"id": "hs-scan", "type": "scan.start"})
        time.sleep(3)
        self._esp32_serial_cmd(port, {"id": "hs-conn", "type": "device.connect", "deviceMac": mac})
        time.sleep(5)
        # Check if we got connected / encrypted / services-ready state
        responses = self._esp32_serial_cmd(port, {"id": "hs-diag", "type": "diag.snapshot"}, timeout=2.0)
        for r in responses:
            if r.get("type") == "device.connected":
                return True
            if r.get("type") == "diag.state":
                st = r.get("payload", {}).get("state", "")
                if st in ("connected", "encrypted", "services-ready", "streaming"):
                    return True
        return False

    def esp32_ble_verify_services(self, mac: str, port: str = "COM4") -> Tuple[bool, str]:
        responses = self._esp32_serial_cmd(port, {"id": "hs-diag", "type": "diag.snapshot"}, timeout=2.0)
        for r in responses:
            if r.get("type") == "diag.state":
                st = r.get("payload", {}).get("state", "")
                if st == "services-ready":
                    return True, "services-ready"
            if r.get("type") == "device.connected":
                return True, "device-connected"
        return False, "no-services-ready"

    # ------------------------------------------------------------------
    # Interactive helpers
    # ------------------------------------------------------------------

    @staticmethod
    def prompt_led_state() -> Optional[str]:
        """Ask operator to report current LED state."""
        print("\n  What does the LED show right now?")
        print("    [0] Not lit at all (off)")
        print("    [1] Blinking green slowly (~1/sec)")
        print("    [2] Blinking green FAST (~4/sec)")
        print("    [3] Solid green (continuously on)")
        print("    [4] Blinking red (~1 per 2 sec)")
        print("    [5] Solid red")
        print("    [6] Blinking red rapidly")
        print("    [?] Unknown / can't see")
        choice = input("  Enter number [0-6,?]: ").strip()
        mapping = {
            "0": "off", "1": "slow_blink", "2": "fast_blink",
            "3": "solid", "4": "charging_red", "5": "charging_complete",
            "6": "low_battery", "?": "unknown",
        }
        return mapping.get(choice, "unknown")
