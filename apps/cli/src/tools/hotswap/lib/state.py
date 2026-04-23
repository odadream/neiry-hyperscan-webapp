#!/usr/bin/env python3
"""State manager — HOTSWAP_STATE.json persistence."""

import json
from pathlib import Path
from datetime import datetime
from typing import Any, Dict

DEVICE_REGISTRY = {
    "FC:E3:27:DF:34:61": {
        "serial": "822058", "name": "Headband Pro", "color": "white", "paired_adapters": [],
    },
    "C0:33:3E:E4:E5:1C": {
        "serial": "821654", "name": "Headband Pro", "color": "black", "paired_adapters": [],
    },
    "C1:CE:E2:E5:3B:A8": {
        "serial": "822204", "name": "Headband Pro", "color": "new",
        "paired_adapters": [], "profile_version": "1.0", "date_added": "2026-04-21",
    },
}

ADAPTER_REGISTRY = {
    "orangepi_hci0": {
        "type": "USB", "chip": "Realtek BT5.3", "host": "192.168.88.20",
        "hci": "hci0", "platform": "linux", "mac": "8C:88:4B:66:D7:A9",
    },
    "orangepi_hci1": {
        "type": "UART", "chip": "Spreadtrum BT5.0", "host": "192.168.88.20",
        "hci": "hci1", "platform": "linux", "mac": "A3:C6:66:18:41:69",
    },
    "windows_intel": {
        "type": "Integrated", "chip": "Intel AX201 BT5.2", "host": "localhost",
        "hci": None, "platform": "windows", "mac": "BC:17:B8:7A:E6:DE",
    },
    "windows_rtl54": {
        "type": "USB", "chip": "Realtek BT5.4", "host": "localhost",
        "hci": None, "platform": "windows", "mac": None,
    },
    "windows_rtl53": {
        "type": "USB", "chip": "Realtek BT5.3", "host": "localhost",
        "hci": None, "platform": "windows", "mac": None,
    },
    "windows_asus": {
        "type": "USB", "chip": "Realtek BT5.0 (ASUS)", "host": "localhost",
        "hci": None, "platform": "windows", "mac": None,
    },
}


class StateManager:
    """JSON state machine for devices + adapters."""

    def __init__(self, path: Path):
        self.path = path
        self.state = self._load()

    def _load(self) -> Dict[str, Any]:
        if self.path.exists():
            try:
                return json.loads(self.path.read_text(encoding="utf-8"))
            except json.JSONDecodeError:
                pass
        return self._default()

    def _default(self) -> Dict[str, Any]:
        return {
            "version": 3,
            "timestamp": datetime.now().isoformat(),
            "devices": {
                mac: {
                    "serial": info["serial"], "name": info["name"],
                    "color": info.get("color", "unknown"), "status": "available",
                    "adapter": None, "owner": None, "since": None,
                    "paired_adapters": info.get("paired_adapters", []),
                    "last_seen": None, "stale": False,
                }
                for mac, info in DEVICE_REGISTRY.items()
            },
            "adapters": {
                name: {
                    "type": info["type"], "chip": info["chip"], "host": info["host"],
                    "hci": info.get("hci"), "platform": info["platform"],
                    "status": "idle", "device": None, "owner": None, "since": None,
                }
                for name, info in ADAPTER_REGISTRY.items()
            },
        }

    def save(self):
        self.state["timestamp"] = datetime.now().isoformat()
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.path.write_text(json.dumps(self.state, indent=2, ensure_ascii=False), encoding="utf-8")

    def reset_device(self, mac: str):
        """Set device to available and clear adapter binding."""
        dev = self.state["devices"].get(mac)
        if not dev:
            return
        adapter = dev.get("adapter")
        dev["status"] = "available"
        dev["adapter"] = None
        dev["owner"] = None
        dev["since"] = None
        dev["stale"] = False
        if adapter and adapter in self.state["adapters"]:
            a = self.state["adapters"][adapter]
            a["status"] = "idle"
            a["device"] = None
            a["owner"] = None

    def mark_adapter_detached(self, name: str):
        a = self.state["adapters"].get(name)
        if a:
            a["status"] = "detached"
            a["device"] = None
            a["owner"] = None

    def add_adapter(self, name: str, info: Dict[str, Any]):
        """Dynamically add a discovered adapter."""
        ADAPTER_REGISTRY[name] = info
        self.state["adapters"][name] = {
            "type": info.get("type", "Unknown"), "chip": info.get("chip", "Unknown"),
            "host": info.get("host", ""), "hci": info.get("hci"),
            "platform": info.get("platform", "linux"),
            "status": "idle", "device": None, "owner": None, "since": None,
        }
