#!/usr/bin/env python3
"""
Scan-and-Register Headband Pro Devices
========================================
Discovers Headband Pro devices via BLE advertisement, decodes factory serial
from manufacturer data (company ID 0xFFFF), and auto-registers new devices
in DEVICE_REGISTRY (TypeScript + Python hotswap state).

Usage:
    python scripts/scan-and-register-devices.py [--register] [--label-start N]

Discovery protocol (reverse-engineered 2026-04-30):
  - Manufacturer ID: 65535 (0xFFFF)
  - Payload: b'\\x08\\x01' + serial_le24(3 bytes) + b'\\x0cP\\x06\\x01' + suffix(1 byte)
  - Serial = little-endian uint24 from bytes [2:5]
"""

import argparse
import asyncio
import json
import re
import struct
import subprocess
import sys
from pathlib import Path
from bleak import BleakScanner

# ---------------------------------------------------------------------------
# Paths
# ---------------------------------------------------------------------------
ROOT = Path(__file__).parent.parent.resolve()
DEVICES_TS = ROOT / "packages/neiry-ble-core/src/devices.ts"
HOTSWAP_STATE_PY = ROOT / "apps/cli/src/tools/hotswap/lib/state.py"
AGENTS_MD = ROOT / "AGENTS.md"

# ---------------------------------------------------------------------------
# Serial decoder
# ---------------------------------------------------------------------------

def decode_serial_from_adv(manufacturer_data: dict) -> int | None:
    """Extract factory serial from BLE advertisement manufacturer data."""
    payload = manufacturer_data.get(65535)
    if not payload or len(payload) < 5:
        return None
    # Expected prefix: \x08\x01, then 3-byte LE serial
    if payload[0:2] != b"\x08\x01":
        return None
    serial_bytes = payload[2:5] + b"\x00"
    return struct.unpack("<I", serial_bytes)[0]


# ---------------------------------------------------------------------------
# Registry helpers
# ---------------------------------------------------------------------------

def load_registered_devices() -> dict[str, dict]:
    """Parse devices.ts to get currently registered MACs."""
    registered: dict[str, dict] = {}
    if not DEVICES_TS.exists():
        return registered
    content = DEVICES_TS.read_text(encoding="utf-8")
    # Simple regex extraction for MAC -> {serial, color}
    pattern = re.compile(
        r"'([0-9a-f]{2}:[0-9a-f]{2}:[0-9a-f]{2}:[0-9a-f]{2}:[0-9a-f]{2}:[0-9a-f]{2})':\s*\{"
        r"[^}]*serial:\s*'(\d+)'[^}]*color:\s*'([^']+)'",
        re.IGNORECASE | re.DOTALL,
    )
    for match in pattern.finditer(content):
        mac = match.group(1).lower()
        registered[mac] = {"serial": match.group(2), "color": match.group(3)}
    return registered


def get_next_label(registered: dict) -> int:
    """Find next available numeric label."""
    labels = set()
    for info in registered.values():
        try:
            labels.add(int(info["color"]))
        except ValueError:
            pass
    return max(labels, default=0) + 1


def add_device_to_devices_ts(mac: str, serial: str, label: str) -> bool:
    """Append new device entry to packages/neiry-ble-core/src/devices.ts."""
    if not DEVICES_TS.exists():
        print(f"[ERR] {DEVICES_TS} not found")
        return False
    content = DEVICES_TS.read_text(encoding="utf-8")
    mac_lc = mac.lower()
    if mac_lc in content.lower():
        print(f"[SKIP] {mac} already in devices.ts")
        return False
    # Insert before the closing `};`
    new_entry = (
        f"  '{mac_lc}': {{\n"
        f"    serial: '{serial}',\n"
        f"    name: 'Headband Pro',\n"
        f"    color: '{label}',\n"
        f"    status: 'active',\n"
        f"  }},\n"
    )
    # Find the last closing `};` of DEVICE_REGISTRY
    closing = "};"
    idx = content.rfind(closing)
    if idx == -1:
        print("[ERR] Could not find DEVICE_REGISTRY closing brace")
        return False
    content = content[:idx] + new_entry + content[idx:]
    DEVICES_TS.write_text(content, encoding="utf-8")
    print(f"[OK] Added {mac} (S/N {serial}, label {label}) to devices.ts")
    return True


def add_device_to_hotswap_state_py(mac: str, serial: str, label: str) -> bool:
    """Append new device entry to hotswap lib/state.py."""
    if not HOTSWAP_STATE_PY.exists():
        print(f"[ERR] {HOTSWAP_STATE_PY} not found")
        return False
    content = HOTSWAP_STATE_PY.read_text(encoding="utf-8")
    mac_uc = mac.upper()
    if mac_uc in content:
        print(f"[SKIP] {mac} already in state.py")
        return False
    # Find the last `}` of DEVICE_REGISTRY dict
    pattern = re.compile(r"(DEVICE_REGISTRY\s*=\s*\{.*?)(\n\})", re.DOTALL)
    match = pattern.search(content)
    if not match:
        print("[ERR] Could not find DEVICE_REGISTRY in state.py")
        return False
    new_entry = (
        f'    "{mac_uc}": {{\n'
        f'        "serial": "{serial}", "name": "Headband Pro", "color": "{label}", "paired_adapters": [],\n'
        f"    }},\n"
    )
    insert_at = match.end(1)
    content = content[:insert_at] + "\n" + new_entry + content[insert_at:]
    HOTSWAP_STATE_PY.write_text(content, encoding="utf-8")
    print(f"[OK] Added {mac} (S/N {serial}, label {label}) to state.py")
    return True


def rebuild_neiry_ble_core() -> bool:
    """Run npm run build in packages/neiry-ble-core."""
    print("[BUILD] Rebuilding neiry-ble-core...")
    result = subprocess.run(
        ["npm", "run", "build"],
        cwd=ROOT / "packages/neiry-ble-core",
        capture_output=True,
        text=True,
    )
    if result.returncode != 0:
        print(f"[ERR] Build failed:\n{result.stderr}")
        return False
    print("[OK] neiry-ble-core rebuilt")
    return True


# ---------------------------------------------------------------------------
# Scan
# ---------------------------------------------------------------------------

async def scan_devices(timeout_sec: float = 10.0) -> dict[str, dict]:
    """Scan BLE and return {mac: {serial, name, rssi}} for Headband devices."""
    found: dict[str, dict] = {}

    def on_detect(device, advertisement_data):
        if not advertisement_data.local_name or "Headband" not in advertisement_data.local_name:
            return
        serial = decode_serial_from_adv(advertisement_data.manufacturer_data)
        if serial is None:
            return
        mac = device.address.upper()
        if mac not in found:
            found[mac] = {
                "serial": str(serial),
                "name": advertisement_data.local_name,
                "rssi": advertisement_data.rssi,
            }

    async with BleakScanner(detection_callback=on_detect):
        await asyncio.sleep(timeout_sec)

    return found


# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------

def main():
    parser = argparse.ArgumentParser(description="Scan and register Headband Pro devices")
    parser.add_argument("--register", action="store_true", help="Auto-register new devices")
    parser.add_argument("--label-start", type=int, default=None, help="Start label from N")
    parser.add_argument("--timeout", type=float, default=10.0, help="Scan timeout seconds")
    args = parser.parse_args()

    print("=" * 60)
    print("  HEADBAND PRO BLE SCANNER")
    print("  Decodes serial from advertisement manufacturer data")
    print("=" * 60)

    registered = load_registered_devices()
    print(f"\n[INFO] {len(registered)} device(s) already registered")
    for mac, info in registered.items():
        print(f"  [{info['color']}] {mac} -> S/N {info['serial']}")

    print(f"\n[SCAN] Scanning for {args.timeout}s...")
    discovered = asyncio.run(scan_devices(args.timeout))

    if not discovered:
        print("\n[RESULT] No Headband devices found.")
        print("  Make sure devices are powered on (LED slow or fast blink)")
        sys.exit(0)

    print(f"\n[RESULT] Found {len(discovered)} device(s):")
    new_devices = []
    for mac, info in discovered.items():
        mac_lc = mac.lower()
        if mac_lc in registered:
            existing = registered[mac_lc]
            print(f"  [{existing['color']}] {mac} -> S/N {info['serial']} (registered)")
        else:
            print(f"  [NEW]   {mac} -> S/N {info['serial']} | RSSI {info['rssi']} dBm")
            new_devices.append(mac)

    if not new_devices:
        print("\n[INFO] No new devices to register.")
        sys.exit(0)

    if not args.register:
        print(f"\n[INFO] {len(new_devices)} new device(s) found.")
        print("  Run with --register to add them to the codebase.")
        sys.exit(0)

    # Auto-register
    next_label = args.label_start if args.label_start is not None else get_next_label(registered)
    print(f"\n[REGISTER] Starting from label {next_label}")
    ts_ok = True
    py_ok = True
    for mac in new_devices:
        serial = discovered[mac]["serial"]
        label = str(next_label)
        ts_ok &= add_device_to_devices_ts(mac, serial, label)
        py_ok &= add_device_to_hotswap_state_py(mac, serial, label)
        next_label += 1

    if ts_ok and py_ok:
        rebuild_neiry_ble_core()
        print("\n[SUCCESS] All new devices registered. Remember to commit changes!")
    else:
        print("\n[WARN] Some registrations failed. Review output above.")
        sys.exit(1)


if __name__ == "__main__":
    main()
