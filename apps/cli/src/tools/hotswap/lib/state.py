#!/usr/bin/env python3
"""State manager — HOTSWAP_STATE.json persistence.

Device state machine tracks physical modes of Headband Pro:
  power_state:  off | on | unknown
  led_state:    off | slow_blink | fast_blink | solid | charging_red | charging_complete | low_battery
  ble_state:    disconnected | advertising | connected | streaming | resist
  bonded_to:    which adapter currently holds bonding keys (one at a time!)
"""

import json
from pathlib import Path
from datetime import datetime
from typing import Any, Dict, Optional

DEVICE_REGISTRY = {
    "C3:D3:02:0E:6A:A8": {
        "serial": "820976", "name": "Headband", "color": "1", "paired_adapters": [],
    },
    "FC:E3:27:DF:34:61": {
        "serial": "822058", "name": "Headband Pro", "color": "2", "paired_adapters": [],
    },
    "C1:CE:E2:E5:3B:A8": {
        "serial": "822204", "name": "Headband Pro", "color": "3",
        "paired_adapters": [], "profile_version": "1.0", "date_added": "2026-04-21",
    },
    "C0:33:3E:E4:E5:1C": {
        "serial": "821654", "name": "Headband Pro", "color": "4", "paired_adapters": [],
    },
    "C1:B9:9B:4E:88:70": {
        "serial": "822222", "name": "Headband Pro", "color": "5", "paired_adapters": [],
    },
    "D3:78:F1:2D:93:BD": {
        "serial": "822273", "name": "Headband Pro", "color": "6", "paired_adapters": [],
    },
    "D3:A1:DF:FD:EC:98": {
        "serial": "822096", "name": "Headband Pro", "color": "7", "paired_adapters": [],
    },
    "C6:82:AE:CB:63:26": {
        "serial": "821477", "name": "Headband Pro", "color": "8", "paired_adapters": [],
    },
    "F9:FC:E1:2B:B6:98": {
        "serial": "821648", "name": "Headband Pro", "color": "9", "paired_adapters": [],
    },
    "DA:C1:43:E4:5D:B0": {
        "serial": "820965", "name": "Headband Pro", "color": "10", "paired_adapters": [],
    },
    "F1:61:AD:FA:F8:A5": {
        "serial": "820907", "name": "Headband Pro", "color": "11", "paired_adapters": [],
    },
    "CE:AB:93:4C:8A:C7": {
        "serial": "821071", "name": "Headband Pro", "color": "12", "paired_adapters": [],
    },
    "C8:58:70:49:AA:78": {
        "serial": "821113", "name": "Headband Pro", "color": "13", "paired_adapters": [],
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
    "esp32_c5": {
        "type": "Bridge", "chip": "ESP32-C5 NimBLE", "host": "localhost",
        "hci": None, "platform": "esp32", "mac": None, "port": "COM4",
    },
}

# LED state → what it means for the operator
LED_STATE_GUIDE = {
    "off":              "Device powered off, discharged, or charging without power",
    "slow_blink":       "Device ON, advertising (1/sec) — ready to connect",
    "fast_blink":       "PAIRING MODE (4/sec) — ready to bond with NEW adapter",
    "solid":            "EEG STREAMING active — data flowing",
    "charging_red":     "Charging in progress (blinks 1 per 2 sec)",
    "charging_complete":"Charge complete (solid red)",
    "low_battery":      "Low battery warning (rapid red blink)",
}

# Which LED states require operator action
LED_ACTION_REQUIRED = {"fast_blink", "low_battery", "off"}


class StateManager:
    """JSON state machine for devices + adapters with Headband Pro mode awareness."""

    def __init__(self, path: Path):
        self.path = path
        self.state = self._load()
        self._migrate_v3()

    def _load(self) -> Dict[str, Any]:
        if self.path.exists():
            try:
                return json.loads(self.path.read_text(encoding="utf-8"))
            except json.JSONDecodeError:
                pass
        return self._default()

    def _default(self) -> Dict[str, Any]:
        return {
            "version": 4,
            "timestamp": datetime.now().isoformat(),
            "devices": {
                mac: {
                    "serial": info["serial"], "name": info["name"],
                    "color": info.get("color", "unknown"), "status": "available",
                    "adapter": None, "owner": None, "since": None,
                    "paired_adapters": info.get("paired_adapters", []),
                    "last_seen": None, "stale": False,
                    # --- NEW: Headband Pro physical state ---
                    "power_state": "unknown",      # off | on | unknown
                    "led_state": "unknown",        # off | slow_blink | fast_blink | solid | charging_red | charging_complete | low_battery | unknown
                    "ble_state": "disconnected",   # disconnected | advertising | connected | streaming | resist
                    "bonded_to": None,             # adapter name that holds current bonding
                    "bonded_at": None,             # ISO timestamp of last bonding
                    "battery_level": None,         # 0-100 or null
                    "services_verified": False,    # Were GATT services confirmed?
                    "pairing_mode_required": False,# Cross-platform switch needs pairing mode
                }
                for mac, info in DEVICE_REGISTRY.items()
            },
            "adapters": {
                name: {
                    "type": info["type"], "chip": info["chip"], "host": info["host"],
                    "hci": info.get("hci"), "platform": info["platform"],
                    "status": "idle", "device": None, "owner": None, "since": None,
                    "bonded_devices": [],          # NEW: list of MACs bonded to this adapter
                }
                for name, info in ADAPTER_REGISTRY.items()
            },
        }

    def _migrate_v3(self):
        """Migrate state from version 3 to 4."""
        if self.state.get("version", 0) >= 4:
            return
        for mac, dev in self.state.get("devices", {}).items():
            # Add new fields with defaults
            dev.setdefault("power_state", "unknown")
            dev.setdefault("led_state", "unknown")
            dev.setdefault("ble_state", "disconnected")
            dev.setdefault("bonded_to", None)
            dev.setdefault("bonded_at", None)
            dev.setdefault("battery_level", None)
            dev.setdefault("services_verified", False)
            dev.setdefault("pairing_mode_required", False)
            # Derive bonded_to from current adapter if connected
            if dev.get("status") == "connected" and dev.get("adapter"):
                dev["bonded_to"] = dev["adapter"]
                dev["ble_state"] = "connected"
        for name, a in self.state.get("adapters", {}).items():
            a.setdefault("bonded_devices", [])
        self.state["version"] = 4
        self.save()

    def save(self):
        self.state["timestamp"] = datetime.now().isoformat()
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.path.write_text(json.dumps(self.state, indent=2, ensure_ascii=False), encoding="utf-8")

    # ------------------------------------------------------------------
    # Device state helpers
    # ------------------------------------------------------------------

    def get_device(self, mac: str) -> Optional[Dict[str, Any]]:
        return self.state["devices"].get(mac)

    def set_device_mode(self, mac: str, **kwargs):
        """Update device physical mode fields (power_state, led_state, ble_state, etc.)."""
        dev = self.state["devices"].get(mac)
        if not dev:
            return
        allowed = {"power_state", "led_state", "ble_state", "bonded_to",
                   "bonded_at", "battery_level", "services_verified",
                   "pairing_mode_required", "last_seen"}
        for k, v in kwargs.items():
            if k in allowed:
                dev[k] = v

    def reset_device(self, mac: str):
        """Set device to available and clear adapter binding."""
        dev = self.state["devices"].get(mac)
        if not dev:
            return
        adapter = dev.get("adapter")
        old_bonded = dev.get("bonded_to")

        dev["status"] = "available"
        dev["adapter"] = None
        dev["owner"] = None
        dev["since"] = None
        dev["stale"] = False
        dev["ble_state"] = "disconnected"
        dev["services_verified"] = False
        # NOTE: bonded_to is NOT cleared here — bonding keys still exist!

        if adapter and adapter in self.state["adapters"]:
            a = self.state["adapters"][adapter]
            a["status"] = "idle"
            a["device"] = None
            a["owner"] = None
            # Remove from bonded_devices list
            if mac.upper() in [m.upper() for m in a.get("bonded_devices", [])]:
                a["bonded_devices"] = [m for m in a["bonded_devices"]
                                        if m.upper() != mac.upper()]

    def clear_bonding(self, mac: str):
        """Clear bonding info — call AFTER remove/unpair from OS."""
        dev = self.state["devices"].get(mac)
        if not dev:
            return
        old_bonded = dev.get("bonded_to")
        dev["bonded_to"] = None
        dev["bonded_at"] = None
        dev["services_verified"] = False
        if old_bonded and old_bonded in self.state["adapters"]:
            a = self.state["adapters"][old_bonded]
            a["bonded_devices"] = [m for m in a.get("bonded_devices", [])
                                    if m.upper() != mac.upper()]

    def record_bonding(self, mac: str, adapter: str):
        """Record that device is now bonded to this adapter."""
        dev = self.state["devices"].get(mac)
        if not dev:
            return
        # Clear old bonding first
        self.clear_bonding(mac)
        dev["bonded_to"] = adapter
        dev["bonded_at"] = datetime.now().isoformat()
        if adapter not in dev.get("paired_adapters", []):
            dev.setdefault("paired_adapters", []).append(adapter)
        if adapter in self.state["adapters"]:
            a = self.state["adapters"][adapter]
            if mac.upper() not in [m.upper() for m in a.get("bonded_devices", [])]:
                a.setdefault("bonded_devices", []).append(mac.upper())

    def is_cross_platform_switch(self, mac: str, new_adapter: str) -> bool:
        """Check if switching to new_adapter requires pairing mode."""
        dev = self.state["devices"].get(mac)
        if not dev:
            return False
        current_bonded = dev.get("bonded_to")
        if not current_bonded:
            return False
        current_plat = ADAPTER_REGISTRY.get(current_bonded, {}).get("platform", "")
        new_plat = ADAPTER_REGISTRY.get(new_adapter, {}).get("platform", "")
        return current_plat != new_plat and current_plat and new_plat

    def needs_pairing_mode(self, mac: str, new_adapter: str) -> bool:
        """Determine if pairing mode (fast blink) is required."""
        dev = self.state["devices"].get(mac)
        if not dev:
            return True  # Unknown device — always pair
        # Never bonded before → needs pairing
        if not dev.get("bonded_to"):
            return True
        # Already bonded to target adapter → no pairing needed
        if dev.get("bonded_to") == new_adapter:
            return False
        # Bonded to different adapter → check if cross-platform
        return self.is_cross_platform_switch(mac, new_adapter)

    # ------------------------------------------------------------------
    # Adapter helpers
    # ------------------------------------------------------------------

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
            "bonded_devices": [],
        }
