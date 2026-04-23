#!/usr/bin/env python3
"""Append-only event log — HOTSWAP_HISTORY.jsonl."""

import json
from pathlib import Path
from datetime import datetime
from typing import Optional


class HistoryLog:
    def __init__(self, path: Path):
        self.path = path
        self._ensure()

    def _ensure(self):
        self.path.parent.mkdir(parents=True, exist_ok=True)

    def write(self, event_type: str, device_mac: str, device_serial: str,
              adapter: Optional[str] = None, owner: Optional[str] = None,
              details: Optional[str] = None):
        entry = {
            "timestamp": datetime.now().isoformat(),
            "event": event_type,
            "device_mac": device_mac,
            "device_serial": device_serial,
            "adapter": adapter,
            "owner": owner,
            "details": details,
        }
        with open(self.path, "a", encoding="utf-8") as f:
            f.write(json.dumps(entry, ensure_ascii=False) + "\n")

    def read(self, limit: int = 50) -> list:
        if not self.path.exists():
            return []
        with open(self.path, "r", encoding="utf-8") as f:
            lines = f.readlines()
        entries = []
        for line in lines[-limit:]:
            try:
                entries.append(json.loads(line.strip()))
            except json.JSONDecodeError:
                continue
        return entries

    def print_recent(self, limit: int = 10):
        entries = self.read(limit)
        if not entries:
            print("    (no history yet)")
            return
        for e in entries:
            ts = e["timestamp"][11:19]
            evt = e["event"].upper()
            serial = e.get("device_serial", "?")
            adapter = e.get("adapter", "-") or "-"
            owner = e.get("owner", "-") or "-"
            print(f"    [{ts}] {evt:8} | S/N {serial} | {adapter:15} | {owner}")
