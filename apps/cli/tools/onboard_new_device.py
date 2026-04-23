#!/usr/bin/env python3
"""
Onboard New Headband Pro Device
================================

Protocol:
  1. BLE scan to discover MAC address (device must be in pairing mode)
  2. SDK verification: connect, read serial/battery/channels, test EEG stream
  3. Register in hotswap state (DEVICE_REGISTRY, bonding tracking)
  4. Register in TypeScript code (KNOWN_DEVICE_MACS, DEVICE_SERIALS)

Usage:
    python onboard_new_device.py [--auto-register] [--yes]

Requirements:
    - CapsuleClient.dll in Capsule v2.0.40 directory
    - Python 3.11+
    - Device in pairing mode (LED blinking fast, 4/sec)
"""

import sys
import os
import time
import json
import re
import argparse
from pathlib import Path
from datetime import datetime
from typing import Optional, Dict, Any, List

# ---------------------------------------------------------------------------
# SDK Setup
# ---------------------------------------------------------------------------
CAPSULE_SDK_PATH = r"D:\YandexDisk\_ODA2\Software\LAB Neiry\Capsule v2.0.40\CapsuleAPI\Windows\Capsule Python\CapsuleClientPython"
CAPSULE_DLL_PATH = r"D:\YandexDisk\_ODA2\Software\LAB Neiry\Capsule v2.0.40\CapsuleAPI\Windows\Lib\CapsuleClient.dll"

sys.path.insert(0, CAPSULE_SDK_PATH)

from Capsule import Capsule
from DeviceLocator import DeviceLocator
from DeviceType import DeviceType
from Device import Device, Device_Connection_Status
from Error import CapsuleException

# ---------------------------------------------------------------------------
# Paths
# ---------------------------------------------------------------------------
PROJECT_ROOT = Path("D:/YandexDisk/_ODA2/Software/LAB Neiry/neiry-hyperscan-webapp")
HOTSWAP_DIR = PROJECT_ROOT / "apps/cli/src/tools/hotswap"
DEVICE_MANAGER_TS = PROJECT_ROOT / "apps/cli/src/device-manager.ts"
INDEX_TS = PROJECT_ROOT / "apps/cli/src/index.ts"
HOTSWAP_STATE_PY = HOTSWAP_DIR / "lib/state.py"
LOGS_DIR = PROJECT_ROOT / "logs"

sys.path.insert(0, str(HOTSWAP_DIR))
from lib import StateManager, DEVICE_REGISTRY, ADAPTER_REGISTRY

STATE_FILE = LOGS_DIR / "HOTSWAP_STATE.json"

# ---------------------------------------------------------------------------
# Event helper
# ---------------------------------------------------------------------------

class EventFiredState:
    def __init__(self):
        self._awake = False
        self._data = None
    def is_awake(self): return self._awake
    def set_awake(self, data=None):
        self._awake = True
        self._data = data
    def sleep(self):
        self._awake = False
        self._data = None
    def get_data(self): return self._data


def wait_event(evt: EventFiredState, name: str, timeout_sec: int, locator=None, poll=0.02):
    print(f"  [WAIT] {name} (max {timeout_sec}s)...")
    for _ in range(int(timeout_sec / poll)):
        if locator: locator.update()
        if evt.is_awake():
            print(f"  [OK] {name} occurred!")
            return True
        time.sleep(poll)
    print(f"  [TIMEOUT] {name}")
    return False


# ---------------------------------------------------------------------------
# Step 1: BLE Scan (via SDK — finds serial, not MAC directly)
# ---------------------------------------------------------------------------

def step1_discover_sdk(locator, capsule_lib, timeout_sec: int = 20) -> List[Any]:
    """Discover devices via Capsule SDK. Returns list of DeviceInfo objects."""
    print("\n" + "=" * 60)
    print("  STEP 1/5: Discover device via SDK")
    print("=" * 60)
    print("\n  Make sure device is in PAIRING MODE (LED blinking fast)")
    print("  Searching...")

    devices_found = []
    seen_serials = set()
    discovery_evt = EventFiredState()
    _discovery_called = False

    def on_device_list(locator, info_list, fail_reason):
        nonlocal _discovery_called
        if _discovery_called:
            return  # Ignore duplicate callbacks (SDK bug)
        _discovery_called = True
        try:
            count = len(info_list)
            print(f"\n  [SDK] Found {count} device(s):")
            for i in range(count):
                try:
                    di = info_list[i]
                    serial = di.get_serial()
                    name = di.get_name()
                    dtype = di.get_type()
                    if serial not in seen_serials:
                        seen_serials.add(serial)
                        devices_found.append(di)
                        print(f"    [{len(devices_found)-1}] S/N: {serial} | Name: {name} | Type: {dtype}")
                except Exception as e:
                    print(f"    [WARN] Error reading device info: {e}")
        except Exception as e:
            print(f"  [WARN] Error in callback: {e}")
        discovery_evt.set_awake()

    locator.set_on_devices_list(on_device_list)
    locator.request_devices(DeviceType.Band, timeout_sec)

    discovered = wait_event(discovery_evt, "device discovery", timeout_sec + 5, locator)

    if not devices_found:
        print("\n[FAIL] No devices found via SDK.")
        print("  Troubleshooting:")
        print("    1. Is the device in pairing mode? (LED blinking fast)")
        print("    2. Is Bluetooth enabled?")
        print("    3. Is the device within 2 meters?")
        print("    4. Try removing from Windows Bluetooth settings first")
        return []

    return devices_found


# ---------------------------------------------------------------------------
# Step 2: SDK Verification
# ---------------------------------------------------------------------------

def step2_verify_sdk(capsule_lib, locator, device_info, test_duration: int = 5) -> Optional[Dict[str, Any]]:
    """Connect via SDK, read all params, test EEG stream. Returns profile dict or None."""
    print("\n" + "=" * 60)
    print("  STEP 2/5: SDK Verification")
    print("=" * 60)

    serial = device_info.get_serial()
    name = device_info.get_name()

    print(f"\n  Target: {name} (S/N: {serial})")

    # Create device
    try:
        device = Device(locator, serial, capsule_lib.get_lib())
        print("  [OK] Device object created")
    except CapsuleException as e:
        print(f"  [FAIL] Cannot create Device object: {e}")
        return None

    # Setup callbacks
    conn_evt = EventFiredState()
    battery_evt = EventFiredState()
    eeg_samples = []
    eeg_evt = EventFiredState()
    mode_evt = EventFiredState()

    def on_conn(dev, status):
        names = {0:"Disconnected", 1:"Connected", 2:"Unsupported"}
        print(f"  [EVENT] Connection: {names.get(int(status), status)}")
        conn_evt.set_awake(int(status))
    def on_battery(dev, charge):
        print(f"  [EVENT] Battery: {charge}%")
        battery_evt.set_awake(charge)
    def on_eeg(dev, eeg):
        cnt = eeg.get_samples_count()
        eeg_samples.append(cnt)
        if len(eeg_samples) <= 3:
            print(f"  [EVENT] EEG: {cnt} samples, {eeg.get_channels_count()} ch")
        eeg_evt.set_awake()
    def on_mode(dev, mode):
        names = {0:"Resist",1:"Signal",2:"Signal+Resist",3:"StartMEMS",4:"StopMEMS",5:"StartPPG",6:"StopPPG"}
        print(f"  [EVENT] Mode: {names.get(int(mode.value), mode.value)}")
        mode_evt.set_awake(int(mode.value))

    device.set_on_connection_status_changed(on_conn)
    device.set_on_battery_charge_changed(on_battery)
    device.set_on_eeg(on_eeg)
    device.set_on_mode_changed(on_mode)

    # Connect
    print("\n  [TEST] Connecting (bipolar=True)...")
    conn_start = time.time()
    try:
        device.connect(bipolarChannels=True)
    except CapsuleException as e:
        print(f"  [FAIL] Connect failed: {e}")
        return None

    connected = wait_event(conn_evt, "connection", 30, locator)
    conn_time_ms = int((time.time() - conn_start) * 1000)

    if not connected or conn_evt.get_data() != 1:
        print(f"  [FAIL] Connection failed (status={conn_evt.get_data()})")
        return None
    print(f"  [OK] Connected in {conn_time_ms}ms")

    # Read device info
    profile = {
        "sdk_verified": True,
        "sdk_version": capsule_lib.get_version(),
        "serial": serial,
        "name": name,
        "connection_time_ms": conn_time_ms,
        "capabilities": {},
        "streaming_test": {},
    }

    try:
        info = device.get_info()
        profile["info"] = {
            "name": info.get_name(),
            "serial": info.get_serial(),
            "type": info.get_type(),
        }
        print(f"  [INFO] Name={info.get_name()}, Serial={info.get_serial()}, Type={info.get_type()}")
    except Exception as e:
        print(f"  [WARN] get_info: {e}")

    # Capabilities
    caps = {}
    try:
        caps["eeg_sample_rate"] = device.get_eeg_sample_rate()
        print(f"  [CAP] EEG: {caps['eeg_sample_rate']} Hz")
    except Exception as e:
        print(f"  [WARN] EEG rate: {e}")
    try:
        caps["mems_sample_rate"] = device.get_mems_sample_rate()
        print(f"  [CAP] MEMS: {caps['mems_sample_rate']} Hz")
    except: pass
    try:
        caps["ppg_sample_rate"] = device.get_ppg_sample_rate()
        print(f"  [CAP] PPG: {caps['ppg_sample_rate']} Hz")
    except: pass
    try:
        ch = device.get_channel_names()
        caps["channels"] = [ch.get_name_by_index(i) for i in range(len(ch))]
        print(f"  [CAP] Channels: {caps['channels']}")
    except Exception as e:
        print(f"  [WARN] Channels: {e}")
    try:
        caps["battery"] = device.get_battery_charge()
        print(f"  [CAP] Battery: {caps['battery']}%")
    except Exception as e:
        print(f"  [WARN] Battery: {e}")
    try:
        caps["ppg_red"] = device.get_ppg_red_amplitude()
        caps["ppg_ir"] = device.get_ppg_ir_amplitude()
        print(f"  [CAP] PPG Red={caps['ppg_red']}, IR={caps['ppg_ir']}")
    except: pass

    profile["capabilities"] = caps

    # Streaming test
    print(f"\n  [TEST] Starting EEG stream ({test_duration}s)...")
    try:
        device.start()
        print("  [OK] Start command sent")
    except CapsuleException as e:
        print(f"  [FAIL] Start failed: {e}")
        device.disconnect()
        return None

    wait_event(mode_evt, "mode change", 5, locator)
    eeg_evt.sleep()
    wait_event(eeg_evt, "EEG data", test_duration, locator)

    stream_start = time.time()
    while time.time() - stream_start < test_duration:
        time.sleep(0.1)
        locator.update()

    total_samples = sum(eeg_samples)
    stream_ok = total_samples > 0
    profile["streaming_test"] = {
        "passed": stream_ok,
        "samples_received": total_samples,
        "duration_sec": test_duration,
        "mode_after_start": mode_evt.get_data(),
    }

    if stream_ok:
        print(f"  [OK] Stream PASSED: {total_samples} samples")
    else:
        print(f"  [FAIL] Stream FAILED: 0 samples")

    # Stop and disconnect
    print("\n  [TEST] Stopping and disconnecting...")
    try: device.stop()
    except: pass
    conn_evt.sleep()
    try: device.disconnect()
    except: pass
    wait_event(conn_evt, "disconnection", 10, locator)

    profile["sdk_verified"] = stream_ok
    return profile


# ---------------------------------------------------------------------------
# Step 3: BLE MAC Discovery
# ---------------------------------------------------------------------------

def step3_find_mac(serial_guess: str) -> Optional[str]:
    """Find BLE MAC via Windows Bluetooth settings or PowerShell."""
    print("\n" + "=" * 60)
    print("  STEP 3/5: Discover BLE MAC address")
    print("=" * 60)
    print("\n  The SDK gives us the serial number, but we need the BLE MAC")
    print("  for our custom CLI code.")

    # Try PowerShell to list paired BLE devices
    import subprocess
    ps = r"""
$devices = Get-PnpDevice -Class Bluetooth | Where-Object { $_.FriendlyName -match '(?i)headband|neiry' }
foreach ($d in $devices) {
    $mac = ""
    if ($d.InstanceId -match 'DEV_([0-9A-F]{12})') {
        $m = $matches[1]
        $mac = $m.Substring(0,2) + ':' + $m.Substring(2,2) + ':' + $m.Substring(4,2) + ':' +
               $m.Substring(6,2) + ':' + $m.Substring(8,2) + ':' + $m.Substring(10,2)
    }
    $d.FriendlyName + "|" + $mac + "|" + $d.InstanceId
}
"""
    try:
        result = subprocess.run(["powershell", "-Command", ps],
                                capture_output=True, text=True, timeout=15)
        lines = result.stdout.strip().split("\n")
        for line in lines:
            if "|" in line:
                parts = line.split("|")
                if len(parts) >= 2 and parts[1]:
                    mac = parts[1].lower()
                    print(f"  [FOUND] MAC: {mac} (from: {parts[0]})")
                    return mac
    except Exception as e:
        print(f"  [WARN] PowerShell scan failed: {e}")

    # Fallback: ask user
    print("\n  Could not auto-detect MAC. Please check Windows Bluetooth settings:")
    print("    Settings -> Bluetooth & devices -> Headband Pro")
    print("    Look for MAC address in device properties")
    mac = input("\n  Enter BLE MAC (format xx:xx:xx:xx:xx:xx): ").strip().lower()
    if re.match(r"^[0-9a-f]{2}(:[0-9a-f]{2}){5}$", mac):
        return mac
    print("  [WARN] Invalid MAC format")
    return None


# ---------------------------------------------------------------------------
# Step 4: Register in code
# ---------------------------------------------------------------------------

def step4_register_code(mac: str, serial: str, name: str, auto: bool = False) -> bool:
    """Register device in TypeScript and Python source files."""
    print("\n" + "=" * 60)
    print("  STEP 4/5: Register device in codebase")
    print("=" * 60)

    changes = []

    # 4a: device-manager.ts — KNOWN_DEVICE_MACS
    if DEVICE_MANAGER_TS.exists():
        content = DEVICE_MANAGER_TS.read_text(encoding="utf-8")
        # Find the Set definition and add MAC
        pattern = r"(const KNOWN_DEVICE_MACS = new Set\(\[)(.*?)(\n\]\);)"
        match = re.search(pattern, content, re.DOTALL)
        if match:
            existing = match.group(2)
            if mac.lower() not in content.lower():
                # Add new MAC before closing bracket
                new_entry = f"  '{mac.lower()}',  // {serial} (onboarded)\n"
                new_block = match.group(1) + existing.rstrip() + "\n" + new_entry + "];"
                content = content[:match.start()] + new_block + content[match.end():]
                if auto:
                    DEVICE_MANAGER_TS.write_text(content, encoding="utf-8")
                    changes.append(f"  [OK] Added MAC to {DEVICE_MANAGER_TS.name}")
                else:
                    changes.append(f"  [PENDING] Add MAC to {DEVICE_MANAGER_TS.name}")
            else:
                changes.append(f"  [SKIP] MAC already in {DEVICE_MANAGER_TS.name}")
        else:
            changes.append(f"  [WARN] Could not find KNOWN_DEVICE_MACS in {DEVICE_MANAGER_TS.name}")
    else:
        changes.append(f"  [WARN] {DEVICE_MANAGER_TS.name} not found")

    # 4b: index.ts — DEVICE_SERIALS
    if INDEX_TS.exists():
        content = INDEX_TS.read_text(encoding="utf-8")
        pattern = r"(const DEVICE_SERIALS: Record<string, string> = \{)(.*?)(\n\};)"
        match = re.search(pattern, content, re.DOTALL)
        if match:
            existing = match.group(2)
            if mac.lower() not in content.lower():
                new_entry = f"  '{mac.lower()}': '{serial}',  // onboarded\n"
                new_block = match.group(1) + existing.rstrip() + "\n" + new_entry + "};"
                content = content[:match.start()] + new_block + content[match.end():]
                if auto:
                    INDEX_TS.write_text(content, encoding="utf-8")
                    changes.append(f"  [OK] Added MAC->serial to {INDEX_TS.name}")
                else:
                    changes.append(f"  [PENDING] Add MAC->serial to {INDEX_TS.name}")
            else:
                changes.append(f"  [SKIP] MAC already in {INDEX_TS.name}")
        else:
            changes.append(f"  [WARN] Could not find DEVICE_SERIALS in {INDEX_TS.name}")
    else:
        changes.append(f"  [WARN] {INDEX_TS.name} not found")

    # 4c: hotswap state.py — DEVICE_REGISTRY
    if HOTSWAP_STATE_PY.exists():
        content = HOTSWAP_STATE_PY.read_text(encoding="utf-8")
        pattern = r"(DEVICE_REGISTRY = \{)(.*?)(\n\})"
        match = re.search(pattern, content, re.DOTALL)
        if match:
            existing = match.group(2)
            mac_upper = mac.upper()
            if mac_upper not in content:
                new_entry = f'    "{mac_upper}": {{\n        "serial": "{serial}", "name": "{name}", "color": "unknown", "paired_adapters": [],\n    }},\n'
                new_block = match.group(1) + existing.rstrip() + "\n" + new_entry + "}"
                content = content[:match.start()] + new_block + content[match.end():]
                if auto:
                    HOTSWAP_STATE_PY.write_text(content, encoding="utf-8")
                    changes.append(f"  [OK] Added to {HOTSWAP_STATE_PY.name}")
                else:
                    changes.append(f"  [PENDING] Add to {HOTSWAP_STATE_PY.name}")
            else:
                changes.append(f"  [SKIP] Already in {HOTSWAP_STATE_PY.name}")
        else:
            changes.append(f"  [WARN] Could not find DEVICE_REGISTRY in {HOTSWAP_STATE_PY.name}")
    else:
        changes.append(f"  [WARN] {HOTSWAP_STATE_PY.name} not found")

    for c in changes:
        print(c)

    if not auto:
        print("\n  Run with --auto-register to apply changes automatically.")
        print("  Or apply the [PENDING] changes manually.")

    return True


# ---------------------------------------------------------------------------
# Step 5: Register in hotswap runtime state
# ---------------------------------------------------------------------------

def step5_register_hotswap(mac: str, serial: str, name: str, profile: Dict[str, Any]) -> bool:
    """Add device to live hotswap state file."""
    print("\n" + "=" * 60)
    print("  STEP 5/5: Register in HotSwap runtime state")
    print("=" * 60)

    state = StateManager(STATE_FILE)

    if mac.upper() in state.state.get("devices", {}):
        print(f"  [SKIP] Device {mac} already in hotswap state")
        return True

    state.state["devices"][mac.upper()] = {
        "serial": serial,
        "name": name,
        "color": "unknown",
        "status": "available",
        "adapter": None,
        "owner": None,
        "since": None,
        "paired_adapters": [],
        "last_seen": datetime.now().isoformat(),
        "stale": False,
        "power_state": "unknown",
        "led_state": "unknown",
        "ble_state": "disconnected",
        "bonded_to": None,
        "bonded_at": None,
        "battery_level": profile.get("capabilities", {}).get("battery"),
        "services_verified": False,
        "pairing_mode_required": False,
        "onboarded_at": datetime.now().isoformat(),
        "onboard_profile": profile,
    }

    state.save()
    print(f"  [OK] Device {serial} registered in hotswap state")
    print(f"  [INFO] Bonded to: (none yet — use 'hotswap.py acquire' to connect)")
    return True


# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------

def main():
    parser = argparse.ArgumentParser(description="Onboard new Headband Pro device")
    parser.add_argument("--auto-register", action="store_true",
                        help="Automatically modify source files")
    parser.add_argument("--yes", "-y", action="store_true",
                        help="Skip interactive prompts")
    parser.add_argument("--test-duration", type=int, default=5,
                        help="EEG stream test duration in seconds")
    args = parser.parse_args()

    print("=" * 60)
    print("  HEADBAND PRO DEVICE ONBOARDING")
    print("  Protocol: SDK verify -> BLE MAC -> register in codebase")
    print("=" * 60)

    # Check DLL
    if not os.path.exists(CAPSULE_DLL_PATH):
        print(f"\n[FATAL] CapsuleClient.dll not found at:\n  {CAPSULE_DLL_PATH}")
        sys.exit(1)

    # Load SDK
    print(f"\n[INIT] Loading Capsule SDK...")
    try:
        capsule = Capsule(CAPSULE_DLL_PATH)
        print(f"[OK] SDK: {capsule.get_version()}")
    except Exception as e:
        print(f"[FATAL] Failed to load SDK: {e}")
        sys.exit(1)

    log_dir = LOGS_DIR / "capsule_logs"
    log_dir.mkdir(parents=True, exist_ok=True)
    locator = DeviceLocator(str(log_dir), capsule.get_lib())

    # Step 1: Discover
    devices = step1_discover_sdk(locator, capsule, timeout_sec=20)
    if not devices:
        sys.exit(1)

    # If multiple, let user pick (or auto-pick if --yes)
    target = devices[0]
    if len(devices) > 1:
        print(f"\n  Multiple devices found:")
        for i, d in enumerate(devices):
            print(f"    [{i}] S/N {d.get_serial()} — {d.get_name()}")
        if args.yes:
            print("  --yes flag set, using first device")
        else:
            choice = input("  Enter number: ").strip()
            try:
                target = devices[int(choice)]
            except (ValueError, IndexError):
                print("  [WARN] Invalid choice, using first device")

    serial = target.get_serial()
    name = target.get_name()

    # Step 2: Verify
    profile = step2_verify_sdk(capsule, locator, target, test_duration=args.test_duration)
    if not profile or not profile.get("sdk_verified"):
        print("\n[FAIL] SDK verification failed. Device NOT registered.")
        sys.exit(1)

    # Step 3: Find MAC
    mac = step3_find_mac(serial)
    if not mac:
        print("\n[FAIL] Could not determine BLE MAC. Device NOT registered.")
        sys.exit(1)

    print(f"\n  [SUMMARY] Device verified:")
    print(f"    S/N:      {serial}")
    print(f"    Name:     {name}")
    print(f"    MAC:      {mac}")
    print(f"    Battery:  {profile.get('capabilities', {}).get('battery', '?')}%")
    print(f"    EEG Rate: {profile.get('capabilities', {}).get('eeg_sample_rate', '?')} Hz")
    print(f"    Channels: {profile.get('capabilities', {}).get('channels', [])}")
    print(f"    Stream:   {'PASS' if profile['streaming_test']['passed'] else 'FAIL'}")

    # Step 4: Register in code
    if args.auto_register or args.yes:
        step4_register_code(mac, serial, name, auto=args.auto_register)
    else:
        print("\n  Register in codebase?")
        resp = input("  [yes/no/preview]: ").strip().lower()
        if resp in ("yes", "y"):
            step4_register_code(mac, serial, name, auto=True)
        elif resp in ("preview", "p"):
            step4_register_code(mac, serial, name, auto=False)
        else:
            print("  [SKIP] Not registering in code")

    # Step 5: Register in hotswap state
    step5_register_hotswap(mac, serial, name, profile)

    # Save full profile
    profile["mac"] = mac
    profile["onboarded_at"] = datetime.now().isoformat()
    out_path = LOGS_DIR / f"device_onboard_{serial}_{datetime.now().strftime('%Y%m%d_%H%M%S')}.json"
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(profile, f, indent=2, ensure_ascii=False)
    print(f"\n[SAVE] Full profile: {out_path}")

    print("\n" + "=" * 60)
    print("  ONBOARDING COMPLETE")
    print("=" * 60)
    print(f"\n  Next steps:")
    print(f"    1. Pair with target adapter:")
    print(f"       python hotswap/hotswap.py pair --device {mac.upper()} --adapter windows_intel")
    print(f"    2. Or acquire directly (will prompt for pairing mode if needed):")
    print(f"       python hotswap/hotswap.py acquire --device {mac.upper()} --adapter windows_intel --owner <you>")
    print()


if __name__ == "__main__":
    main()
