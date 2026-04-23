#!/usr/bin/env python3
"""Network auditor — detect discrepancies between state and reality."""

import re
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from typing import Any, Dict, List, Optional, Callable

from .state import ADAPTER_REGISTRY
from .scanner import HardwareScanner


@dataclass
class Finding:
    severity: str       # critical, warning, info
    category: str       # adapter, device, network
    entity: str
    expected: str
    actual: str
    suggestion: str
    auto_fixable: bool = False
    fix_action: Optional[Callable] = field(default=None, repr=False)


class Auditor:
    """Compare saved state against real hardware."""

    def __init__(self, state: Dict[str, Any], scanner: HardwareScanner, config: Dict[str, Any]):
        self.state = state
        self.scanner = scanner
        self.config = config
        self.findings: List[Finding] = []
        self.opi_reachable = False

    def run(self) -> List[Finding]:
        self.findings = []

        self._check_opi_network()
        if self.opi_reachable:
            self._check_opi_adapters()
        self._check_windows_adapters()
        self._check_device_connections()
        self._check_stale()

        return self.findings

    def _check_opi_network(self):
        self.opi_reachable = self.scanner.opi_reachable()
        if not self.opi_reachable:
            host = self.scanner.remote.opi_host
            self.findings.append(Finding(
                "critical", "network", "orangepi",
                f"SSH reachable at {host}", "Connection timeout",
                f"Check OrangePi power/network. Update IP: hotswap.py config --set opi.host=<ip>",
            ))

    def _check_opi_adapters(self):
        detected = self.scanner.opi_adapters()  # {hci: mac}
        registry_opi = {n: i for n, i in ADAPTER_REGISTRY.items() if i.get("platform") == "linux"}

        # Check registered adapters
        for name, info in registry_opi.items():
            hci = info.get("hci")
            mac = info.get("mac", "").upper()
            if hci not in detected:
                self.findings.append(Finding(
                    "warning", "adapter", name,
                    f"present as {hci}", "not found in hciconfig",
                    "Adapter may be unplugged or hci numbering changed.",
                    auto_fixable=False,
                ))
            elif mac and detected[hci] != mac:
                self.findings.append(Finding(
                    "warning", "adapter", name,
                    f"MAC {mac} on {hci}", f"MAC {detected[hci]} on {hci}",
                    "hci numbering changed after reboot.",
                    auto_fixable=True,
                    fix_action=lambda n=name, h=hci, m=detected[hci]: self._remap_hci(n, h, m),
                ))

        # Discover new adapters
        for hci, mac in detected.items():
            known = any(info.get("hci") == hci or info.get("mac", "").upper() == mac
                      for info in registry_opi.values())
            if not known:
                self.findings.append(Finding(
                    "info", "adapter", f"orangepi_{hci}",
                    "not in registry", f"found: {hci} MAC {mac}",
                    "New adapter detected.",
                    auto_fixable=True,
                    fix_action=lambda h=hci, m=mac: self._add_opi_adapter(h, m),
                ))

    def _check_windows_adapters(self):
        detected = self.scanner.windows_adapters()  # {name: {vidpid, status}}
        detected_vids = {d["vidpid"] for d in detected.values()}
        vid_map = self.config.get("windows", {}).get("adapter_vid_pids", {})

        for vidpid, adapter_name in vid_map.items():
            if vidpid not in detected_vids:
                self.findings.append(Finding(
                    "critical", "adapter", adapter_name,
                    f"on Windows (VID:PID {vidpid})", "not found in Get-PnpDevice",
                    "Adapter detached from Windows. Check if moved to OrangePi.",
                    auto_fixable=True,
                    fix_action=lambda n=adapter_name: self._detach_adapter(n),
                ))
            else:
                for d in detected.values():
                    if d["vidpid"] == vidpid and d["status"] != "OK":
                        self.findings.append(Finding(
                            "warning", "adapter", adapter_name,
                            "status OK", f"status {d['status']}",
                            "Check driver or reconnect adapter.",
                        ))

    def _check_device_connections(self):
        if not self.config.get("audit", {}).get("verify_ble_connections", True):
            return

        for mac, dev in self.state.get("devices", {}).items():
            if dev.get("status") != "connected":
                continue
            adapter = dev.get("adapter")
            if not adapter:
                continue
            ainfo = self.state.get("adapters", {}).get(adapter)
            if not ainfo:
                continue

            connected = False
            if ainfo.get("platform") == "linux" and self.opi_reachable:
                connected = self.scanner.opi_device_connected(mac)
            elif ainfo.get("platform") == "windows":
                connected = self.scanner.windows_device_connected(mac)

            if not connected:
                self.findings.append(Finding(
                    "warning", "device", f"{dev['name']} S/N {dev['serial']}",
                    f"connected to {adapter}", "BLE reports disconnected",
                    "Device may have been disconnected (reboot, battery, sleep).",
                    auto_fixable=True,
                    fix_action=lambda m=mac: self._reset_device(m),
                ))

    def _check_stale(self):
        minutes = self.config.get("audit", {}).get("stale_timeout_minutes", 30)
        cutoff = datetime.now() - timedelta(minutes=minutes)

        for mac, dev in self.state.get("devices", {}).items():
            last = dev.get("last_seen")
            if not last:
                continue
            try:
                if datetime.fromisoformat(last) < cutoff and dev.get("status") == "connected":
                    self.findings.append(Finding(
                        "warning", "device", f"{dev['name']} S/N {dev['serial']}",
                        "recently verified", f"last seen {last[:19]}",
                        f"Connection stale (> {minutes} min).",
                        auto_fixable=True,
                        fix_action=lambda m=mac: self._reset_device(m),
                    ))
            except ValueError:
                pass

    # ------------------------------------------------------------------
    # Fix actions
    # ------------------------------------------------------------------

    def _detach_adapter(self, name: str):
        a = self.state.get("adapters", {}).get(name)
        if a:
            a["status"] = "detached"
            a["device"] = None
            a["owner"] = None
        print(f"  [FIX] Marked {name} as detached")

    def _remap_hci(self, name: str, hci: str, mac: str):
        if name in self.state.get("adapters", {}):
            self.state["adapters"][name]["hci"] = hci
        ADAPTER_REGISTRY[name]["hci"] = hci
        print(f"  [FIX] Remapped {name} to {hci}")

    def _add_opi_adapter(self, hci: str, mac: str):
        name = f"orangepi_{hci}"
        ADAPTER_REGISTRY[name] = {
            "type": "USB", "chip": "Unknown", "host": self.scanner.remote.opi_host,
            "hci": hci, "platform": "linux", "mac": mac,
        }
        self.state["adapters"][name] = {
            "type": "USB", "chip": "Unknown", "host": self.scanner.remote.opi_host,
            "hci": hci, "platform": "linux",
            "status": "idle", "device": None, "owner": None, "since": None,
        }
        print(f"  [FIX] Added {name} (MAC {mac})")

    def _reset_device(self, mac: str):
        dev = self.state.get("devices", {}).get(mac)
        if not dev:
            return
        adapter = dev.get("adapter")
        dev["status"] = "available"
        dev["adapter"] = None
        dev["owner"] = None
        dev["since"] = None
        dev["stale"] = False
        if adapter and adapter in self.state.get("adapters", {}):
            a = self.state["adapters"][adapter]
            a["status"] = "idle"
            a["device"] = None
            a["owner"] = None
        print(f"  [FIX] Reset device {mac} to available")

    # ------------------------------------------------------------------
    # Reporting
    # ------------------------------------------------------------------

    def print_report(self):
        critical = [f for f in self.findings if f.severity == "critical"]
        warnings = [f for f in self.findings if f.severity == "warning"]
        infos = [f for f in self.findings if f.severity == "info"]

        print("\n  --- AUDIT RESULTS ---")
        for f in critical:
            self._print_one("CRITICAL", f)
        for f in warnings:
            self._print_one("WARNING", f)
        for f in infos:
            self._print_one("INFO", f)

        print(f"\n  Summary: {len(critical)} critical, {len(warnings)} warnings, {len(infos)} info")
        if critical or warnings:
            print("  Run with --fix to apply safe fixes.")

    def _print_one(self, label: str, f: Finding):
        icon = {"CRITICAL": "!!", "WARNING": "!", "INFO": "i"}[label]
        print(f"\n  [{icon}] [{label}] {f.category.upper()}: {f.entity}")
        print(f"      Expected: {f.expected}")
        print(f"      Actual:   {f.actual}")
        print(f"      Suggest:  {f.suggestion}")
        if f.auto_fixable:
            print(f"      Auto-fix: Available")

    def apply_fixes(self, fix_all: bool = False) -> int:
        fixed = 0
        for f in self.findings:
            if f.auto_fixable and f.fix_action:
                if fix_all or f.severity in ("warning", "info"):
                    f.fix_action()
                    fixed += 1
        return fixed
