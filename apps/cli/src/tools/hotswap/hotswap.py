#!/usr/bin/env python3
"""
HotSwap Protocol v4 — CLI entry point.

Headband Pro mode-aware device manager.

Commands:
  status          Show all devices, adapters, and their modes
  init            Initialize/reset state file
  acquire         Connect device to adapter (with auto pairing-mode detection)
  release         Disconnect and free device
  reset           Hard reset device state
  switch          Move device from one adapter to another
  disconnect      Just disconnect, don't change state
  pair            Full pairing cycle: remove old bonding + pairing mode + bond
  probe           Detect real device state (LED, BLE, services)
  led             Record LED state reported by operator
  audit           Verify state against real hardware
  discover        Scan for new devices and adapters
  config          Get/set configuration values
  history         Show connection history
"""

import sys
import argparse
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))

from lib import (
    ConfigManager, StateManager, HistoryLog,
    RemoteExecutor, HardwareScanner, Auditor,
    DEVICE_REGISTRY, ADAPTER_REGISTRY,
    LED_STATE_GUIDE,
)

BASE_DIR = Path("D:/YandexDisk/_ODA2/Software/LAB Neiry/neiry-hyperscan-webapp/logs")
STATE_FILE = BASE_DIR / "HOTSWAP_STATE.json"
HISTORY_FILE = BASE_DIR / "HOTSWAP_HISTORY.jsonl"
CONFIG_FILE = BASE_DIR / "HOTSWAP_CONFIG.json"


# ------------------------------------------------------------------
# Formatting
# ------------------------------------------------------------------

def _led_icon(led_state: str) -> str:
    return {
        "off": "OFF", "slow_blink": "GRN~", "fast_blink": "GRN!",
        "solid": "GRN*", "charging_red": "RED~", "charging_complete": "RED*",
        "low_battery": "RED!", "unknown": "?",
    }.get(led_state, "?")


def _ble_icon(ble_state: str) -> str:
    return {
        "disconnected": "disc", "advertising": "adv",
        "connected": "conn", "streaming": "STRM", "resist": "R",
    }.get(ble_state, "?")


def fmt_status(dev):
    c = "W" if dev.get("color") == "white" else "B" if dev.get("color") == "black" else "?"
    stale = " [STALE]" if dev.get("stale") else ""
    led = _led_icon(dev.get("led_state", "unknown"))
    ble = _ble_icon(dev.get("ble_state", "disconnected"))
    bonded = dev.get("bonded_to", "-") or "-"
    svc = "+srv" if dev.get("services_verified") else "-srv"

    if dev["status"] == "connected":
        return (
            f"    [{c} ON]{stale} {dev['name']} S/N {dev['serial']}  {led} {ble} {svc}\n"
            f"          -> Adapter: {dev['adapter']} | Owner: {dev['owner']}\n"
            f"          -> Bonded to: {bonded} | Since: {dev['since'][:19] if dev['since'] else 'N/A'}"
        )
    else:
        s = f"    [{c}  ]{stale} {dev['name']} S/N {dev['serial']}  {led} {ble} {svc} (available)"
        if dev.get("last_seen"):
            s += f"\n          -> Last seen: {dev['last_seen'][:19]}"
        if dev.get("bonded_to"):
            s += f" | Bonded to: {dev['bonded_to']}"
        return s


def fmt_adapter(name, a):
    icon = "[L]" if a.get("platform") == "linux" else "[W]"
    st = a.get("status", "idle")
    bonded = ", ".join(a.get("bonded_devices", [])) or "none"
    if st == "active":
        return (
            f"    [{icon} ON] {name} ({a['type']}/{a['chip']})\n"
            f"           -> Device: {a.get('device', 'none')} | Owner: {a.get('owner', 'none')}\n"
            f"           -> Bonded devices: {bonded}"
        )
    elif st == "detached":
        return f"    [{icon} XX] {name} — DETACHED"
    elif st == "error":
        return f"    [{icon} !!] {name} — ERROR"
    return f"    [{icon}  ] {name} — idle (bonded: {bonded})"


# ------------------------------------------------------------------
# Commands
# ------------------------------------------------------------------

def cmd_status(state, history, args):
    print("\n" + "=" * 65)
    print("  HotSwap BLE Device Manager v4 — Headband Pro Mode Aware")
    print("=" * 65)
    print(f"\n  Last update: {state.state['timestamp']}")
    print("\n  Devices:")
    for mac, dev in state.state["devices"].items():
        print(fmt_status(dev))
    print("\n  Adapters:")
    for name, a in state.state["adapters"].items():
        print(fmt_adapter(name, a))
    if args.verbose:
        print("\n  Legend:")
        print("    LED: OFF=off GRN~=slow(1/s) GRN!=fast(4/s) GRN*=solid RED~=charging RED*=full RED!=low")
        print("    BLE: disc=disconnected adv=advertising conn=connected STRM=stream R=resist")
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

    # --- NEW: Check if pairing mode is required ---
    needs_pairing = state.needs_pairing_mode(args.device, args.adapter)
    if needs_pairing:
        print(f"\n! Device {dev['serial']} needs PAIRING MODE for adapter {args.adapter}")
        if not args.yes:
            ok = remote.prompt_pairing_mode()
            if not ok:
                return print("ERR Pairing mode not confirmed. Aborting.")
        else:
            print("  --yes flag set, assuming pairing mode is active")
        dev["pairing_mode_required"] = True
        dev["led_state"] = "fast_blink"
    else:
        print(f"\n  Device already bonded to {args.adapter} — no pairing needed")
        dev["pairing_mode_required"] = False

    print(f"\n-> Switching {dev['name']} S/N {dev['serial']} to {args.adapter}...")

    prev_adapter = dev.get("adapter") or ""
    if args.adapter.startswith("orangepi_"):
        if prev_adapter.startswith("windows_"):
            remote.win_ble_remove_bonding(args.device)
        elif prev_adapter.startswith("esp32_"):
            port = ADAPTER_REGISTRY.get(prev_adapter, {}).get("port", "COM4")
            remote.esp32_ble_remove_bonding(args.device, port)
        hci = ADAPTER_REGISTRY.get(args.adapter, {}).get("hci", "hci1")
        ok = remote.opi_ble_pair(args.device, hci)
        if ok:
            state.record_bonding(args.device, args.adapter)
            # Verify services
            has_svc, _ = remote.opi_ble_verify_services(args.device, hci)
            dev["services_verified"] = has_svc
            if not has_svc:
                print("! WARNING: No GATT services detected — pairing may have failed")
    elif args.adapter.startswith("windows_"):
        if prev_adapter.startswith("orangepi_"):
            remote.opi_ble_remove_bonding(args.device)
        elif prev_adapter.startswith("esp32_"):
            port = ADAPTER_REGISTRY.get(prev_adapter, {}).get("port", "COM4")
            remote.esp32_ble_remove_bonding(args.device, port)
        remote.win_ble_pair(args.device)
        state.record_bonding(args.device, args.adapter)
        # Windows pairing is manual — can't verify services automatically
        dev["services_verified"] = False
    elif args.adapter.startswith("esp32_"):
        if prev_adapter.startswith("windows_"):
            remote.win_ble_remove_bonding(args.device)
        elif prev_adapter.startswith("orangepi_"):
            remote.opi_ble_remove_bonding(args.device)
        port = ADAPTER_REGISTRY.get(args.adapter, {}).get("port", "COM4")
        ok = remote.esp32_ble_pair(args.device, port)
        if ok:
            state.record_bonding(args.device, args.adapter)
            has_svc, _ = remote.esp32_ble_verify_services(args.device, port)
            dev["services_verified"] = has_svc
            if not has_svc:
                print("! WARNING: Services not verified on ESP32 — may need pairing mode retry")
        else:
            print("! WARNING: ESP32 connect did not confirm — check serial/COM port")

    dev["status"] = "connected"
    dev["adapter"] = args.adapter
    dev["owner"] = args.owner
    from datetime import datetime
    dev["since"] = dev["last_seen"] = datetime.now().isoformat()
    dev["stale"] = False
    dev["ble_state"] = "connected"

    ainfo["status"] = "active"
    ainfo["device"] = args.device
    ainfo["owner"] = args.owner
    ainfo["since"] = datetime.now().isoformat()

    state.save()
    history.write("acquire", args.device, dev["serial"], args.adapter, args.owner,
                  details=f"pairing_required={needs_pairing}")
    print(f"\n[OK] Acquired {dev['name']} S/N {dev['serial']} on {args.adapter}")
    if needs_pairing:
        print("     Remember: device is now bonded to this adapter only.")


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
    if not dev:
        return print(f"ERR Unknown device: {args.device}")

    # Check cross-platform switch
    is_cross = state.is_cross_platform_switch(args.device, args.adapter)
    if is_cross:
        print(f"\n! CROSS-PLATFORM SWITCH detected:")
        print(f"  Currently bonded to: {dev.get('bonded_to', 'unknown')}")
        print(f"  Target adapter:      {args.adapter}")
        print(f"  This requires PAIRING MODE (fast blink) on the device!")
        if not args.yes:
            ok = remote.prompt_pairing_mode()
            if not ok:
                return print("ERR Pairing mode not confirmed. Aborting.")
        # Remove bonding from old adapter first
        old_adapter = dev.get("adapter") or dev.get("bonded_to")
        if old_adapter:
            _remove_bonding(remote, old_adapter, args.device)
            state.clear_bonding(args.device)

    if dev and dev.get("adapter") and dev["adapter"] != args.adapter:
        cmd_release(state, history, remote, argparse.Namespace(
            device=args.device, owner=dev.get("owner")))
    cmd_acquire(state, history, remote, args)


def cmd_pair(state, history, remote, args):
    """Full pairing cycle: remove old bonding → pairing mode → bond → verify."""
    dev = state.state["devices"].get(args.device)
    if not dev:
        return print(f"ERR Unknown device: {args.device}")
    if args.adapter not in state.state["adapters"]:
        return print(f"ERR Unknown adapter: {args.adapter}")

    print(f"\n{'='*60}")
    print(f"  FULL PAIRING CYCLE for {dev['name']} S/N {dev['serial']}")
    print(f"{'='*60}")

    # Step 1: Remove existing bonding everywhere
    old_bonded = dev.get("bonded_to")
    if old_bonded:
        print(f"\n[1/4] Removing old bonding from {old_bonded}...")
        _remove_bonding(remote, old_bonded, args.device)
        state.clear_bonding(args.device)
    else:
        print("\n[1/4] No existing bonding to remove")

    # Step 2: Prompt for pairing mode
    print("\n[2/4] Prepare device for pairing mode")
    if not args.yes:
        ok = remote.prompt_pairing_mode()
        if not ok:
            return print("ERR Pairing mode not confirmed. Aborting.")
    else:
        print("  --yes flag set, assuming pairing mode is active")

    state.set_device_mode(args.device, led_state="fast_blink", pairing_mode_required=True)

    # Step 3: Pair with target adapter
    print(f"\n[3/4] Pairing with {args.adapter}...")
    if args.adapter.startswith("orangepi_"):
        hci = ADAPTER_REGISTRY.get(args.adapter, {}).get("hci", "hci1")
        ok = remote.opi_ble_pair(args.device, hci)
        if ok:
            state.record_bonding(args.device, args.adapter)
    elif args.adapter.startswith("windows_"):
        remote.win_ble_pair(args.device)
        state.record_bonding(args.device, args.adapter)
        ok = True
    elif args.adapter.startswith("esp32_"):
        port = ADAPTER_REGISTRY.get(args.adapter, {}).get("port", "COM4")
        ok = remote.esp32_ble_pair(args.device, port)
        if ok:
            state.record_bonding(args.device, args.adapter)

    if not ok:
        print("[FAIL] Pairing failed")
        return

    # Step 4: Verify
    print("\n[4/4] Verifying services...")
    if args.adapter.startswith("orangepi_"):
        has_svc, out = remote.opi_ble_verify_services(args.device, hci)
    elif args.adapter.startswith("esp32_"):
        port = ADAPTER_REGISTRY.get(args.adapter, {}).get("port", "COM4")
        has_svc, out = remote.esp32_ble_verify_services(args.device, port)
    else:
        has_svc, out = remote.win_ble_verify_services(args.device)

    dev["services_verified"] = has_svc
    state.save()

    if has_svc:
        print(f"[OK] Pairing complete! Services verified on {args.adapter}")
        history.write("pair", args.device, dev["serial"], args.adapter, None,
                      details="services_verified=yes")
    else:
        print(f"[WARN] Paired but NO GATT services — may need pairing mode retry")
        history.write("pair", args.device, dev["serial"], args.adapter, None,
                      details="services_verified=no")


def cmd_probe(state, remote, args):
    """Detect real device state by scanning and probing."""
    dev = state.state["devices"].get(args.device)
    if not dev:
        return print(f"ERR Unknown device: {args.device}")

    print(f"\n{'='*60}")
    print(f"  PROBE: {dev['name']} S/N {dev['serial']}")
    print(f"{'='*60}")

    # Check current adapter bonding
    bonded_to = dev.get("bonded_to")
    if bonded_to:
        ainfo = state.state["adapters"].get(bonded_to)
        if ainfo:
            print(f"\n  Recorded bonding: {bonded_to} ({ainfo.get('platform', '?')})")
            plat = ainfo.get("platform")
            if plat == "linux":
                is_bonded = remote.opi_device_bonded(args.device)
                is_conn = remote.opi_device_connected(args.device)
            elif plat == "esp32":
                port = ainfo.get("port", "COM4")
                responses = remote._esp32_serial_cmd(port, {"id": "hs-diag", "type": "diag.snapshot"}, timeout=2.0)
                is_conn = any(r.get("type") == "device.connected" for r in responses)
                is_bonded = is_conn  # ESP32 stores bond in NVS; if connected, bonded
            else:
                is_bonded = remote.windows_device_bonded(args.device)
                is_conn = remote.windows_device_connected(args.device)
            print(f"  OS reports: bonded={'yes' if is_bonded else 'no'}, connected={'yes' if is_conn else 'no'}")

    # Ask operator for LED state
    print("\n  --- Operator observation ---")
    led = remote.prompt_led_state()
    state.set_device_mode(args.device, led_state=led)

    # Infer states from LED
    if led == "off":
        state.set_device_mode(args.device, power_state="off", ble_state="disconnected")
    elif led == "slow_blink":
        state.set_device_mode(args.device, power_state="on", ble_state="advertising")
    elif led == "fast_blink":
        state.set_device_mode(args.device, power_state="on", ble_state="advertising", pairing_mode_required=True)
    elif led == "solid":
        state.set_device_mode(args.device, power_state="on", ble_state="streaming")
    elif led in ("charging_red", "charging_complete"):
        state.set_device_mode(args.device, power_state="on")
    elif led == "low_battery":
        state.set_device_mode(args.device, power_state="on", battery_level=5)

    state.save()
    print(f"\n[OK] Recorded state: LED={led}, BLE={dev.get('ble_state')}")
    print(f"     Guide: {LED_STATE_GUIDE.get(led, 'Unknown')}")


def cmd_led(state, args):
    """Record LED state without probing."""
    dev = state.state["devices"].get(args.device)
    if not dev:
        return print(f"ERR Unknown device: {args.device}")

    if args.state:
        led = args.state
    else:
        from lib.remote import RemoteExecutor
        led = RemoteExecutor.prompt_led_state()

    if led not in LED_STATE_GUIDE and led != "unknown":
        return print(f"ERR Unknown LED state: {led}. Valid: {', '.join(LED_STATE_GUIDE.keys())}")

    state.set_device_mode(args.device, led_state=led)
    state.save()
    print(f"[OK] Recorded LED={led} for {dev['serial']}")
    print(f"     {LED_STATE_GUIDE.get(led, '')}")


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

    print("\n[1/6] OrangePi connectivity...")
    print("[2/6] OrangePi adapters...")
    print("[3/6] Windows adapters...")
    print("[4/6] Device connections...")
    print("[5/6] Bonding consistency...")
    print("[6/6] LED state plausibility + stale check...")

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


# ------------------------------------------------------------------
# Helpers
# ------------------------------------------------------------------

def _disconnect(remote, adapter, mac):
    a = ADAPTER_REGISTRY.get(adapter, {})
    if a.get("platform") == "linux":
        remote.opi_ble_disconnect(mac)
    elif a.get("platform") == "windows":
        remote.win_ble_disconnect(mac)
    elif a.get("platform") == "esp32":
        port = a.get("port", "COM4")
        remote.esp32_ble_disconnect(mac, port)


def _remove_bonding(remote, adapter, mac):
    a = ADAPTER_REGISTRY.get(adapter, {})
    if a.get("platform") == "linux":
        hci = a.get("hci", "hci1")
        remote.opi_ble_remove_bonding(mac, hci)
    elif a.get("platform") == "windows":
        remote.win_ble_remove_bonding(mac)
    elif a.get("platform") == "esp32":
        port = a.get("port", "COM4")
        remote.esp32_ble_remove_bonding(mac, port)


# ------------------------------------------------------------------
# Main
# ------------------------------------------------------------------

def main():
    parser = argparse.ArgumentParser(description="HotSwap BLE Device Manager v4 — Headband Pro Mode Aware")
    parser.add_argument("command", choices=[
        "acquire", "release", "reset", "status", "init",
        "history", "switch", "disconnect", "pair", "probe", "led",
        "audit", "discover", "config",
    ])
    parser.add_argument("--device", "-d")
    parser.add_argument("--adapter", "-a")
    parser.add_argument("--owner", "-o")
    parser.add_argument("--force", "-f", action="store_true")
    parser.add_argument("--yes", "-y", action="store_true", help="Skip interactive prompts (assume pairing mode)")
    parser.add_argument("--verbose", "-v", action="store_true")
    parser.add_argument("--fix", action="store_true")
    parser.add_argument("--fix-all", action="store_true")
    parser.add_argument("--set")
    parser.add_argument("--get")
    parser.add_argument("--state", help="LED state for 'led' command")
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
    elif args.command == "pair":
        if not all([args.device, args.adapter]):
            parser.error("pair requires --device, --adapter")
        cmd_pair(state, history, remote, args)
    elif args.command == "probe":
        if not args.device:
            parser.error("probe requires --device")
        cmd_probe(state, remote, args)
    elif args.command == "led":
        if not args.device:
            parser.error("led requires --device")
        cmd_led(state, args)
    elif args.command == "audit":
        cmd_audit(state, config, args)
    elif args.command == "discover":
        cmd_discover(state, config, args)
    elif args.command == "config":
        cmd_config(config, args)


if __name__ == "__main__":
    main()
