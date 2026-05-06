#!/usr/bin/env python3
"""
Scan-and-Register Headband Pro Devices
========================================
Discovers Headband Pro devices via BLE advertisement, decodes factory serial
from manufacturer data (company ID 0xFFFF), and auto-registers new devices
in DEVICE_REGISTRY (TypeScript + Python hotswap state).

Usage:
    python scripts/scan-and-register-devices.py [--register] [--label-start N]
    python scripts/scan-and-register-devices.py --expect-colors 4,5,6,7 [--timeout SEC]
    python scripts/scan-and-register-devices.py --wizard [--wizard-timeout SEC]

    Wizard: prompts for factory serial + operator label, scans BLE until that serial appears in
    advertising, writes MAC → packages/neiry-ble-core/src/devices.ts and hotswap state.py.
    Wrapper: pwsh scripts/headset-lab-wizard.ps1

Discovery protocol (reverse-engineered 2026-04-30):
  - Manufacturer ID: 65535 (0xFFFF)
  - Payload: b'\\x08\\x01' + serial_le24(3 bytes) + b'\\x0cP\\x06\\x01' + suffix(1 byte)
  - Serial = little-endian uint24 from bytes [2:5]
"""

import argparse
import asyncio
import re
import struct
import subprocess
import sys
import shutil
from datetime import datetime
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


def remove_mac_entry_devices_ts(content: str, mac_lc: str) -> str:
    """Remove one DEVICE_REGISTRY block for mac_lc (normalized lowercase hex)."""
    mac_pat = re.escape(mac_lc)
    block = re.compile(
        rf"\n  '{mac_pat}':\s*\{{\n(?:    .*\n)+?  \}},",
        re.IGNORECASE | re.MULTILINE,
    )
    return block.sub("", content)


def remove_mac_entry_state_py(content: str, mac_uc: str) -> str:
    """Remove one DEVICE_REGISTRY entry; MAC upper with colons."""
    mac_m = normalize_bt_mac_lc(mac_uc).upper().replace("-", ":")
    mac_pat = re.escape(mac_m)
    block = re.compile(
        rf'\n    "{mac_pat}":\s*\{{.*?\n    \}},',
        re.DOTALL,
    )
    return block.sub("", content)


def normalize_bt_mac_lc(addr: str) -> str:
    s = addr.strip().replace("-", ":").lower()
    parts = s.split(":")
    if len(parts) != 6:
        raise ValueError(f"MAC must have 6 octets: {addr!r}")
    return ":".join(f"{int(p, 16):02x}" for p in parts)


def remove_stale_serial_entries_devices_ts(content: str, serial: str, keep_mac_lc: str) -> str:
    """Drop registry blocks whose serial matches but MAC differs (replacement handset)."""
    keep = normalize_bt_mac_lc(keep_mac_lc)
    blk = re.compile(
        r"\n  '(([0-9a-f]{2}:){5}[0-9a-f]{2})':\s*\{.*?\n  \},\n",
        re.IGNORECASE | re.DOTALL,
    )

    def sub(m: re.Match) -> str:
        frag = m.group(0)
        if f"serial: '{serial}'" not in frag:
            return frag
        mac = normalize_bt_mac_lc(m.group(1))
        return "" if mac != keep else frag

    return blk.sub(lambda m: sub(m), content)


def remove_stale_serial_entries_state_py(content: str, serial: str, keep_mac_uc: str) -> str:
    keep = normalize_bt_mac_lc(keep_mac_uc.upper())
    pat = re.compile(
        r'\n    "(?:(?:[0-9A-F]{2}:){5}[0-9A-F]{2})":\s*\{.*?"serial"\s*:\s*"'
        + re.escape(serial)
        + r'".*?\n    \},',
        re.DOTALL,
    )

    def sub(m: re.Match) -> str:
        hdr = re.match(r'\n    "(([0-9A-F]{2}:){5}[0-9A-F]{2})":', m.group(0), re.IGNORECASE)
        if not hdr:
            return m.group(0)
        mac = normalize_bt_mac_lc(hdr.group(1))
        return "" if mac != keep else m.group(0)

    return pat.sub(lambda m: sub(m), content)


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
    """Append new device entry to hotswap lib/state.py (before ADAPTER_REGISTRY)."""
    if not HOTSWAP_STATE_PY.exists():
        print(f"[ERR] {HOTSWAP_STATE_PY} not found")
        return False
    content = HOTSWAP_STATE_PY.read_text(encoding="utf-8")
    mac_uc = normalize_bt_mac_lc(mac).upper()
    if f'"{mac_uc}"' in content:
        print(f"[SKIP] {mac} already in state.py")
        return False
    needle = "\n}\n\nADAPTER_REGISTRY"
    ci = content.find(needle)
    if ci == -1:
        print("[ERR] Could not find DEVICE_REGISTRY end (before ADAPTER_REGISTRY) in state.py")
        return False
    new_entry = (
        f'    "{mac_uc}": {{\n'
        f'        "serial": "{serial}", "name": "Headband Pro", "color": "{label}", "paired_adapters": [],\n'
        f"    }},\n"
    )
    content = content[:ci] + "\n" + new_entry + content[ci:]
    HOTSWAP_STATE_PY.write_text(content, encoding="utf-8")
    print(f"[OK] Added {mac} (S/N {serial}, label {label}) to state.py")
    return True


def _wizard_backup(path: Path) -> None:
    if not path.exists():
        return
    stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
    bak = path.with_name(f"{path.name}.bak-wizard-{stamp}")
    bak.write_text(path.read_text(encoding="utf-8"), encoding="utf-8")
    print(f"[INFO] Backup: {bak}")


def upsert_devices_ts(mac_lc: str, serial: str, label: str) -> bool:
    if not DEVICES_TS.exists():
        print(f"[ERR] {DEVICES_TS} not found")
        return False
    mac_lc_n = normalize_bt_mac_lc(mac_lc)
    content = DEVICES_TS.read_text(encoding="utf-8")
    content = remove_stale_serial_entries_devices_ts(content, serial, keep_mac_lc=mac_lc_n)
    content = remove_mac_entry_devices_ts(content, mac_lc_n)
    entry = (
        f"  '{mac_lc_n}': {{\n"
        f"    serial: '{serial}',\n"
        f"    name: 'Headband Pro',\n"
        f"    color: '{label}',\n"
        f"    status: 'active',\n"
        f"  }},\n"
    )
    idx = content.rfind("};")
    if idx == -1:
        print("[ERR] devices.ts: missing DEVICE_REGISTRY closing `};`")
        return False
    content = content[:idx] + entry + content[idx:]
    DEVICES_TS.write_text(content, encoding="utf-8")
    print(f"[OK] devices.ts → {mac_lc_n} S/N {serial} label {label}")
    return True


def upsert_state_py(mac_uc: str, serial: str, label: str) -> bool:
    if not HOTSWAP_STATE_PY.exists():
        print(f"[ERR] {HOTSWAP_STATE_PY} not found")
        return False
    mac_uc_n = normalize_bt_mac_lc(mac_uc).upper()
    content = HOTSWAP_STATE_PY.read_text(encoding="utf-8")
    content = remove_stale_serial_entries_state_py(content, serial, keep_mac_uc=mac_uc_n)
    content = remove_mac_entry_state_py(content, mac_uc_n)
    needle = "\n}\n\nADAPTER_REGISTRY"
    ci = content.find(needle)
    if ci == -1:
        print("[ERR] state.py: expected DEVICE_REGISTRY block before ADAPTER_REGISTRY")
        return False
    insert = (
        f'    "{mac_uc_n}": {{\n'
        f'        "serial": "{serial}", "name": "Headband Pro", "color": "{label}", "paired_adapters": [],\n'
        f"    }},\n"
    )
    content = content[:ci] + "\n" + insert + content[ci:]
    HOTSWAP_STATE_PY.write_text(content, encoding="utf-8")
    print(f"[OK] state.py → {mac_uc_n} S/N {serial} label {label}")
    return True


def upsert_registry_pair(mac_uc: str, serial: str, label: str) -> bool:
    """
    Rewrite devices.ts + state.py for this MAC/serial/label (add or replace).
    Removes stale rows that used the same serial on a different MAC.
    """
    try:
        mac_lc = normalize_bt_mac_lc(mac_uc)
    except ValueError as e:
        print(f"[ERR] {e}")
        return False

    _wizard_backup(DEVICES_TS)
    _wizard_backup(HOTSWAP_STATE_PY)
    if not upsert_devices_ts(mac_lc, serial, label):
        return False
    if not upsert_state_py(mac_uc, serial, label):
        return False
    return True


def purge_mac_registry(mac_lc: str) -> None:
    """Remove one MAC from both device registries (label-conflict cleanup)."""
    mac_lc = normalize_bt_mac_lc(mac_lc)
    if DEVICES_TS.exists():
        content = DEVICES_TS.read_text(encoding="utf-8")
        content = remove_mac_entry_devices_ts(content, mac_lc)
        DEVICES_TS.write_text(content, encoding="utf-8")
        print(f"[INFO] Dropped {mac_lc} from devices.ts (label conflict)")
    if HOTSWAP_STATE_PY.exists():
        content = HOTSWAP_STATE_PY.read_text(encoding="utf-8")
        content = remove_mac_entry_state_py(content, mac_lc.upper())
        HOTSWAP_STATE_PY.write_text(content, encoding="utf-8")
        print(f"[INFO] Dropped {mac_lc.upper()} from hotswap state.py (label conflict)")


def run_wizard(*, sweep_sec: float) -> None:
    print("=" * 60)
    print("  HEADSET LAB WIZARD (serial → BLE scan → MAC → registry)")
    print("=" * 60)
    print("")
    print("  Turn ON exactly one headset. Keep it advertising (blink).")
    print("  Sources: packages/neiry-ble-core/src/devices.ts + cli hotswap state.py")
    print("")

    raw_serial = input("Factory serial number (digits on box/device): ").strip().replace(" ", "")
    if not raw_serial.isdigit():
        print("[ERR] Serial must be decimal digits.")
        sys.exit(1)

    raw_label = input("Operator headset label / number (e.g. 1..7): ").strip()
    if not raw_label:
        print("[ERR] Empty label.")
        sys.exit(1)

    registered = load_registered_devices()
    conflicts = [m for m, inf in registered.items() if inf["color"] == raw_label and inf["serial"] != raw_serial]
    if conflicts:
        print("")
        print("[WARN] Label already assigned to another device:")
        for m in conflicts:
            print(f"  label {raw_label}: MAC {m} S/N {registered[m]['serial']}")
        yn = input("Remove old MAC(s) from repo and assign this label to the new headset? [y/N] ").strip().lower()
        if yn not in {"y", "yes"}:
            print("Abort.")
            sys.exit(1)
        for m in conflicts:
            purge_mac_registry(m)

    round_no = 0
    winner: tuple[str, dict] | None = None  # MAC_UC, discovery row
    while winner is None:
        round_no += 1
        print("")
        print(f"[SCAN #{round_no}] {sweep_sec:.0f}s — watch for advertisement…")
        batch = asyncio.run(scan_devices(sweep_sec))
        for mac, row in sorted(batch.items(), key=lambda x: x[1].get("rssi", -999), reverse=True):
            if row["serial"] == raw_serial:
                winner = (mac.upper(), row)
                break
        if winner:
            print(f"[MATCH] MAC {winner[0]}  S/N {winner[1]['serial']}  RSSI {winner[1]['rssi']} dBm")
            break

        tails = sorted({row["serial"] for row in batch.values()}) if batch else []
        if batch:
            print(f"     Seen headsets (adv serials): {', '.join(tails)}")
        else:
            print("     No decoded Headband ads this sweep.")
        cont = (
            input("Not found yet. Press Enter for another sweep, or Q to quit: ").strip().lower()
        )
        if cont == "q":
            print("Quit.")
            sys.exit(2)

    mac_uc = winner[0]
    try:
        seen = normalize_bt_mac_lc(mac_uc)
    except ValueError:
        print(f"[ERR] Bad MAC from scanner: {mac_uc!r}")
        sys.exit(1)
    stale_serial = [
        (m, inf)
        for m, inf in registered.items()
        if inf["serial"] == raw_serial and normalize_bt_mac_lc(m) != seen
    ]
    if stale_serial:
        print("")
        print("[INFO] Removing older registry rows with same factory serial:")
        for m, inf in stale_serial:
            print(f"       drop MAC {m} (was label {inf['color']})")

    if upsert_registry_pair(mac_uc, raw_serial, raw_label):
        if rebuild_neiry_ble_core():
            print("")
            print("[SUCCESS] Registry updated. Review diff and commit.")
        else:
            sys.exit(1)
    else:
        sys.exit(1)


def rebuild_neiry_ble_core() -> bool:
    """Run npm run build in packages/neiry-ble-core."""
    print("[BUILD] Rebuilding neiry-ble-core...")
    npm_exec = shutil.which("npm") or shutil.which("npm.cmd")
    if not npm_exec:
        print("[WARN] npm not found in PATH; skip package rebuild.")
        return True
    result = subprocess.run(
        [npm_exec, "run", "build"],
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
    parser.add_argument(
        "--wizard",
        action="store_true",
        help="Interactive: enter serial + label, scan until seen in BLE adv, update registries",
    )
    parser.add_argument("--label-start", type=int, default=None, help="Start label from N")
    parser.add_argument("--timeout", type=float, default=10.0, help="Scan timeout seconds")
    parser.add_argument(
        "--expect-colors",
        default="",
        metavar="LIST",
        help=(
            "Comma-separated headset labels (devices.ts color field), e.g. 4,5,6,7. "
            "Exit 2 if any matching registered MAC was not seen in this scan (BLE advertising)."
        ),
    )
    parser.add_argument(
        "--wizard-timeout",
        type=float,
        default=12.0,
        help="Seconds per BLE sweep in --wizard mode",
    )
    args = parser.parse_args()

    if args.wizard and args.register:
        parser.error("Use either --wizard or --register, not both")

    if args.wizard:
        run_wizard(sweep_sec=args.wizard_timeout)
        return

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

    expect_raw = (args.expect_colors or "").strip()
    if expect_raw:
        want = {c.strip() for c in expect_raw.split(",") if c.strip()}
        expected = [(mac, inf) for mac, inf in registered.items() if inf["color"] in want]
        found_colors = {inf["color"] for _, inf in expected}
        undocumented = want - found_colors
        if undocumented:
            print(
                f"\n[EXPECT-FAIL] --expect-colors includes labels not in DEVICE_REGISTRY: "
                f"{', '.join(sorted(undocumented, key=lambda x: (len(x), x)))}"
            )
            sys.exit(2)
        if not expected:
            print("\n[EXPECT-FAIL] No registered devices match --expect-colors.")
            sys.exit(2)
        disc_by_mac: dict[str, dict] = {}
        for k, v in discovered.items():
            try:
                disc_by_mac[normalize_bt_mac_lc(k)] = v
            except ValueError:
                continue
        missing: list[str] = []
        for mac, inf in expected:
            m = normalize_bt_mac_lc(mac)
            if m not in disc_by_mac:
                missing.append(f"label {inf['color']} MAC {m} S/N {inf['serial']}")
        if missing:
            print("\n[EXPECT-FAIL] Registered headset(s) not seen in BLE advertisements:")
            for line in missing:
                print(f"  - {line}")
            print("  Power on those headsets (slow blink). Increase --timeout if RSSI is weak.")
            sys.exit(2)
        print(f"\n[EXPECT-OK] All {len(expected)} headset(s) for --expect-colors seen in scan.")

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
