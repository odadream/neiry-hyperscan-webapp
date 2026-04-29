#!/usr/bin/env python3
"""Config manager — HOTSWAP_CONFIG.json read/write."""

import json
from pathlib import Path
from typing import Any, Dict

DEFAULT_CONFIG = {
    "opi": {
        "host": "192.168.88.20",
        "user": "root",
        "password": "orangepi",
        "backup_hosts": ["orangepi.local"],
        "ssh_timeout": 5,
        "cmd_timeout": 30,
    },
    "windows": {
        "auto_detect_adapters": True,
        "adapter_vid_pids": {
            "8087:0026": "windows_intel",
            "0bda:a728": "windows_rtl54",
            "0bda:a729": "windows_rtl53",
            "0b05:190e": "windows_asus",
        },
    },
    "audit": {
        "stale_timeout_minutes": 30,
        "auto_fix_safe": False,
        "discover_new_devices": True,
        "discover_new_adapters": True,
        "verify_ble_connections": True,
    },
}


class ConfigManager:
    """Dot-notation config access: config.get('opi.host'), config.set('opi.host', '1.2.3.4')."""

    def __init__(self, path: Path):
        self.path = path
        self.cfg = self._load()

    def _load(self) -> Dict[str, Any]:
        if self.path.exists():
            try:
                loaded = json.loads(self.path.read_text(encoding="utf-8"))
                # deep merge with defaults
                merged = DEFAULT_CONFIG.copy()
                for k, v in loaded.items():
                    if isinstance(v, dict) and k in merged and isinstance(merged[k], dict):
                        merged[k] = {**merged[k], **v}
                    else:
                        merged[k] = v
                return merged
            except (json.JSONDecodeError, TypeError):
                pass
        return DEFAULT_CONFIG.copy()

    def save(self):
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.path.write_text(json.dumps(self.cfg, indent=2, ensure_ascii=False), encoding="utf-8")

    def get(self, key: str, default=None):
        parts = key.split(".")
        val = self.cfg
        for p in parts:
            if isinstance(val, dict) and p in val:
                val = val[p]
            else:
                return default
        return val

    def set(self, key: str, value):
        # Auto-convert types
        if isinstance(value, str):
            if value.lower() in ("true", "yes", "on"):
                value = True
            elif value.lower() in ("false", "no", "off"):
                value = False
            else:
                try:
                    if "." in value:
                        value = float(value)
                    else:
                        value = int(value)
                except ValueError:
                    pass
        parts = key.split(".")
        d = self.cfg
        for p in parts[:-1]:
            if p not in d:
                d[p] = {}
            d = d[p]
        d[parts[-1]] = value
        self.save()
