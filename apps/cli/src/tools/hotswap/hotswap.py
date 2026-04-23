#!/usr/bin/env python3
"""
HotSwap Protocol v3 — CLI entry point.

Unix-way: thin wrapper around lib/ modules.
"""

import sys
import argparse
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))

from lib import (
    ConfigManager, StateManager, HistoryLog,
    RemoteExecutor, HardwareScanner, Auditor,
    DEVICE_REGISTRY, ADAPTER_REGISTRY,
)

BASE_DIR = Path("D:/YandexDisk/_ODA2/Software/LAB Neiry/neiry-hyperscan-webapp/logs")
STATE_FILE = BASE_DIR / "HOTSWAP_STATE.json"
HISTORY_FILE = BASE_DIR / "HOTSWAP_HISTORY.jsonl"
CONFIG_FILE = BASE_DIR / "HOTSWAP_CONFIG.json"


def fmt_status(dev):
    c = "W" if dev.get("color") == "white" else "B" if dev.get("color") == "black" else "?"
    stale = " [STALE]" if dev.get("stale") else ""
    if dev["status"] == "connected":
        return (
            f"    [{c} ON]{stale} {dev['name']} S/N {dev['serial']}\n"
            f"          -> Adapter: {dev['adapter']} | Owner: {dev['owner']}\n"
            f"          -> Since: {dev['since'][:19] if dev['since'] else 'N/A'}"
        )
    else:
        s = f"    [{c}  ]{stale} {dev['name']} S/N {dev['serial']} (available)"
        if dev.get("last_seen"):
            s += f"\n          -> Last seen: {dev['last_seen'][:19]}"
        return s


def fmt_adapter(name, a):
    icon = "[L]" if a.get("platform") == "linux" else "[W]"
    st = a.get("status", "idle")
    if st == "active":
        return (
            f"    [{icon} ON] {name} ({a['type']}/{a['chip']})\n"
            f"           -> Device: {a.get('device', 'none')} | Owner: {a.get('owner', 'none')}"
        )
    elif st == "detached":
        return f"    [{icon} XX] {name} — DETACHED"
    elif st == "error":
        return f"    [{icon} !!] {name} — ERROR"
    return f"    [{icon}  ] {name} — idle"


def cmd_status(state, history, args):
    print("\n" + "=" * 65)
    print("  HotSwap BLE Device Manager v3")
    print("=" * 65)
    print(f"\n  Last update: {state.state['timestamp']}")
    print("\n  Devices:")
    for mac, dev in state.state["devices"].items():
        print(fmt_status(dev))
    print("\n  Adapters:")
    for name, a in state.state["adapters"].items():
        print(fmt_adapter(name, a))
    if args.verbose:
        print("\n  Recent History:")
        history.print_recent(10)
    print()


def cmd_acquire(state, history, remote, args):
    dev = state.state["devices"].get(args.device)
    if not dev:
        return print(f"ERR Unknown device: {args.device}")
    if args.adapter not in state.state["adapters"]:
        return print(f"ERR Unknown adapter: {args.adapter}")

    # Mutex check
    if dev["status"] == "connected":
        if dev["owner"] == args.owner and dev["adapter"] == args.adapter:
            return print(f"OK Already owned by {args.owner} on {args.adapter}")
        if not args.force:
            return print(f"ERR Busy on {dev['adapter']} (owner: {dev['owner']}). Use --force.")
        print(f"! Forcing release from {dev['owner']}...")
        _disconnect(remote, dev["adapter"], args.device)
        state.reset_device(args.device)

    # Adapter check
    ainfo = state.state["adapters"][args.adapter]
    if ainfo["status"] == "active" and ainfo["device"] != args.device:
        other = ainfo["device"]
        print(f"! Adapter busy with {other}. Releasing...")
        _disconnect(remote, args.adapter, other)
        state.reset_device(other)

    print(f"\n-> Switching {dev['name']} S/N {dev['serial']} to {args.adapter}...")

    prev_adapter = dev.get("adapter") or ""
    if args.adapter.startswith("orangepi_"):
        if prev_adapter.startswith("windows_"):
            remote.win_ble_disconnect(args.device)
        hci = ADAPTER_REGISTRY.get(args.adapter, {}).get("hci", "hci1")
        remote.opi_ble_pair(args.device, hci)
    elif args.adapter.startswith("windows_"):
        if prev_adapter.startswith("orangepi_"):
            remote.opi_ble_disconnect(args.device)
        remote.win_ble_pair(args.device)

    dev["status"] = "connected"
    dev["adapter"] = args.adapter
    dev["owner"] = args.owner
    from datetime import datetime
    dev["since"] = dev["last_seen"] = datetime.now().isoformat()
    dev["stale"] = False
    if args.adapter not in dev.get("paired_adapters", []):
        dev.setdefault("paired_adapters", []).append(args.adapter)

    ainfo["status"] = "active"
    ainfo["device"] = args.device
    ainfo["owner"] = args.owner
    ainfo["since"] = datetime.now().isoformat()

    state.save()
    history.write("acquire", args.device, dev["serial"], args.adapter, args.owner)
    print(f"\n[OK] Acquired {dev['name']} S/N {dev['serial']} on {args.adapter}")


def cmd_release(state, history, remote, args):
    dev = state.state["devices"].get(args.device)
    if not dev:
        return print(f"ERR Unknown device: {args.device}")
    if dev["status"] != "connected":
        return print(f"WARN Not connected")
    adapter = dev["adapter"]
    if adapter:
        _disconnect(remote, adapter, args.device)
    state.reset_device(args.device)
    state.save()
    history.write("release", args.device, dev["serial"], adapter, args.owner)
    print(f"[OK] Released {dev['name']} S/N {dev['serial']}")


def cmd_reset(state, history, remote, args):
    dev = state.state["devices"].get(args.device)
    if dev and dev.get("adapter"):
        _disconnect(remote, dev["adapter"], args.device)
    state.reset_device(args.device)
    state.save()
    history.write("reset", args.device, dev["serial"] if dev else "?")
    print(f"[OK] Reset complete")


def cmd_switch(state, history, remote, args):
    dev = state.state["devices"].get(args.device)
    if dev and dev.get("adapter") and dev["adapter"] != args.adapter:
        cmd_release(state, history, remote, argparse.Namespace(
            device=args.device, owner=dev.get("owner")))
    cmd_acquire(state, history, remote, args)


def cmd_audit(state, config, args):
    remote = RemoteExecutor(
        config.get("opi.host", "192.168.88.20"),
        config.get("opi.user", "root"),
        config.get("opi.ssh_timeout", 5),
        config.get("opi.cmd_timeout", 30),
    )
    scanner = HardwareScanner(remote)
    auditor = Auditor(state.state, scanner, config.cfg)

    print("\n" + "=" * 65)
    print("  HotSwap Network Audit")
    print("=" * 65)

    print("\n[1/4] OrangePi connectivity...")
    print("[2/4] OrangePi adapters...")
    print("[3/4] Windows adapters...")
    print("[4/4] Device connections + stale states...")

    auditor.run()
    auditor.print_report()

    if args.fix or args.fix_all:
        fixed = auditor.apply_fixes(fix_all=args.fix_all)
        state.save()
        config.save()
        print(f"\n[OK] Applied {fixed} fixes, state saved")


def cmd_discover(state, config, args):
    remote = RemoteExecutor(
        config.get("opi.host", "192.168.88.20"),
        config.get("opi.user", "root"),
    )
    scanner = HardwareScanner(remote)

    print("\n" + "=" * 65)
    print("  Discovery Mode")
    print("=" * 65)

    print("\n  Windows BLE devices:")
    for name, mac in scanner.windows_devices():
        known = mac in state.state.get("devices", {})
        print(f"    [{'KNOWN' if known else 'NEW'}] {name} ({mac})")

    print("\n  OrangePi adapters:")
    if scanner.opi_reachable():
        for hci, mac in scanner.opi_adapters().items():
            known = any(a.get("hci") == hci or a.get("mac", "").upper() == mac
                      for a in ADAPTER_REGISTRY.values())
            print(f"    [{'KNOWN' if known else 'NEW'}] {hci} MAC {mac}")
    else:
        print("    [ERR] OrangePi unreachable")
    print()


def cmd_config(config, args):
    if args.set:
        if "=" not in args.set:
            return print("ERR --set requires key=value")
        k, v = args.set.split("=", 1)
        config.set(k, v)
        print(f"[OK] Set {k} = {v}")
    elif args.get:
        print(f"{args.get} = {config.get(args.get)}")
    else:
        import json
        print(json.dumps(config.cfg, indent=2, ensure_ascii=False))


def _disconnect(remote, adapter, mac):
    a = ADAPTER_REGISTRY.get(adapter, {})
    if a.get("platform") == "linux":
        remote.opi_ble_disconnect(mac)
    elif a.get("platform") == "windows":
        remote.win_ble_disconnect(mac)


def main():
    parser = argparse.ArgumentParser(description="HotSwap BLE Device Manager v3")
    parser.add_argument("command", choices=[
        "acquire", "release", "reset", "status", "init",
        "history", "switch", "disconnect",
        "audit", "discover", "config",
    ])
    parser.add_argument("--device", "-d")
    parser.add_argument("--adapter", "-a")
    parser.add_argument("--owner", "-o")
    parser.add_argument("--force", "-f", action="store_true")
    parser.add_argument("--verbose", "-v", action="store_true")
    parser.add_argument("--fix", action="store_true")
    parser.add_argument("--fix-all", action="store_true")
    parser.add_argument("--set")
    parser.add_argument("--get")
    args = parser.parse_args()

    config = ConfigManager(CONFIG_FILE)
    state = StateManager(STATE_FILE)
    history = HistoryLog(HISTORY_FILE)
    remote = RemoteExecutor(
        config.get("opi.host", "192.168.88.20"),
        config.get("opi.user", "root"),
        config.get("opi.ssh_timeout", 5),
        config.get("opi.cmd_timeout", 30),
    )

    if args.command == "status":
        cmd_status(state, history, args)
    elif args.command == "init":
        state.save()
        print("[OK] State initialized")
        cmd_status(state, history, args)
    elif args.command == "history":
        print("\n" + "=" * 65)
        print("  Connection History")
        print("=" * 65)
        history.print_recent(50)
        print()
    elif args.command == "acquire":
        if not all([args.device, args.adapter, args.owner]):
            parser.error("acquire requires --device, --adapter, --owner")
        cmd_acquire(state, history, remote, args)
    elif args.command == "release":
        if not args.device:
            parser.error("release requires --device")
        cmd_release(state, history, remote, args)
    elif args.command == "reset":
        if not args.device:
            parser.error("reset requires --device")
        cmd_reset(state, history, remote, args)
    elif args.command == "switch":
        if not all([args.device, args.adapter, args.owner]):
            parser.error("switch requires --device, --adapter, --owner")
        cmd_switch(state, history, remote, args)
    elif args.command == "disconnect":
        if not args.device:
            parser.error("disconnect requires --device")
        dev = state.state["devices"].get(args.device)
        if dev and dev.get("adapter"):
            _disconnect(remote, dev["adapter"], args.device)
        else:
            print("Device not connected")
    elif args.command == "audit":
        cmd_audit(state, config, args)
    elif args.command == "discover":
        cmd_discover(state, config, args)
    elif args.command == "config":
        cmd_config(config, args)


if __name__ == "__main__":
    main()
