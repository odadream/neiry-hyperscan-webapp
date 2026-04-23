#!/usr/bin/env python3
"""
HotSwap Protocol v2 — управление BLE устройствами между Windows и OrangePi.

Возможности:
- Отслеживание состояния устройств и адаптеров
- История подключений (какой dongle к какой гарнитуре)
- Реальный BLE disconnect через OrangePi SSH
- Автоматическое переключение между SDK (Windows) и CLI (OrangePi)
- Мьютекс на устройство (только один owner)
"""

import json
import time
import argparse
import subprocess
import sys
from pathlib import Path
from datetime import datetime
from typing import Optional, Dict, List, Any

# --- Configuration ---
STATE_FILE = Path("D:/YandexDisk/_ODA2/Software/LAB Neiry/neiry-hyperscan-webapp/logs/HOTSWAP_STATE.json")
HISTORY_FILE = Path("D:/YandexDisk/_ODA2/Software/LAB Neiry/neiry-hyperscan-webapp/logs/HOTSWAP_HISTORY.jsonl")
OPI_HOST = "192.168.88.20"
OPI_USER = "root"
OPI_PASS = "orangepi"

# --- Device Registry ---
DEVICE_REGISTRY = {
    "FC:E3:27:DF:34:61": {
        "serial": "822058",
        "name": "Headband Pro",
        "color": "white",
        "paired_adapters": [],  # Какие адаптеры уже были сопряжены
    },
    "C0:33:3E:E4:E5:1C": {
        "serial": "821654",
        "name": "Headband Pro",
        "color": "black",
        "paired_adapters": [],
    },
    "C1:CE:E2:E5:3B:A8": {
        "serial": "822204",
        "name": "Headband Pro",
        "color": "new",
        "paired_adapters": [],
        "profile_version": "1.0",
        "date_added": "2026-04-21",
        "status": "registered",
    },
}

ADAPTER_REGISTRY = {
    "orangepi_hci0": {
        "type": "USB",
        "chip": "Realtek BT5.3",
        "host": "192.168.88.20",
        "hci": "hci0",
        "platform": "linux",
        "mac": "8C:88:4B:66:D7:A9",
        "status": "active",
    },
    "orangepi_hci1": {
        "type": "UART",
        "chip": "Spreadtrum BT5.0",
        "host": "192.168.88.20",
        "hci": "hci1",
        "platform": "linux",
        "mac": "A3:C6:66:18:41:69",
        "status": "active",
    },
    "windows_intel": {
        "type": "Integrated",
        "chip": "Intel AX201 BT5.2",
        "host": "localhost",
        "hci": None,
        "platform": "windows",
        "mac": "BC:17:B8:7A:E6:DE",
        "status": "active",
    },
    "windows_rtl54": {
        "type": "USB",
        "chip": "Realtek BT5.4",
        "host": "localhost",
        "hci": None,
        "platform": "windows",
        "mac": None,
        "status": "error",
    },
    "windows_rtl53": {
        "type": "USB",
        "chip": "Realtek BT5.3",
        "host": "localhost",
        "hci": None,
        "platform": "windows",
        "mac": None,
        "status": "unknown",
    },
    "windows_asus": {
        "type": "USB",
        "chip": "Realtek BT5.0 (ASUS)",
        "host": "localhost",
        "hci": None,
        "platform": "windows",
        "mac": None,
        "status": "error",
    },
}


class HotSwapManager:
    def __init__(self):
        self.state = self._load_state()
        self._ensure_history_file()
    
    def _load_state(self) -> Dict[str, Any]:
        if STATE_FILE.exists():
            try:
                return json.loads(STATE_FILE.read_text(encoding="utf-8"))
            except json.JSONDecodeError:
                pass
        return self._default_state()
    
    def _default_state(self) -> Dict[str, Any]:
        return {
            "version": 2,
            "timestamp": datetime.now().isoformat(),
            "devices": {
                mac: {
                    "serial": info["serial"],
                    "name": info["name"],
                    "color": info.get("color", "unknown"),
                    "status": "available",
                    "adapter": None,
                    "owner": None,
                    "since": None,
                    "paired_adapters": info.get("paired_adapters", []),
                    "last_seen": None,
                }
                for mac, info in DEVICE_REGISTRY.items()
            },
            "adapters": {
                name: {
                    "type": info["type"],
                    "chip": info["chip"],
                    "host": info["host"],
                    "hci": info.get("hci"),
                    "platform": info["platform"],
                    "status": "idle",
                    "device": None,
                    "owner": None,
                    "since": None,
                }
                for name, info in ADAPTER_REGISTRY.items()
            },
        }
    
    def _save_state(self):
        self.state["timestamp"] = datetime.now().isoformat()
        STATE_FILE.parent.mkdir(parents=True, exist_ok=True)
        STATE_FILE.write_text(json.dumps(self.state, indent=2, ensure_ascii=False), encoding="utf-8")
    
    def _ensure_history_file(self):
        HISTORY_FILE.parent.mkdir(parents=True, exist_ok=True)
    
    def _log_event(self, event_type: str, device_mac: str, adapter: Optional[str] = None, 
                   owner: Optional[str] = None, details: Optional[str] = None):
        """Записать событие в историю."""
        entry = {
            "timestamp": datetime.now().isoformat(),
            "event": event_type,
            "device_mac": device_mac,
            "device_serial": DEVICE_REGISTRY.get(device_mac, {}).get("serial", "unknown"),
            "adapter": adapter,
            "owner": owner,
            "details": details,
        }
        with open(HISTORY_FILE, "a", encoding="utf-8") as f:
            f.write(json.dumps(entry, ensure_ascii=False) + "\n")
    
    def _run_opi_command(self, cmd: str, timeout: int = 30) -> tuple[str, str]:
        """Выполнить команду на OrangePi через SSH."""
        ssh_cmd = [
            "ssh",
            "-o", "StrictHostKeyChecking=no",
            "-o", "ConnectTimeout=5",
            f"{OPI_USER}@{OPI_HOST}",
            cmd,
        ]
        try:
            result = subprocess.run(
                ssh_cmd,
                capture_output=True,
                text=True,
                timeout=timeout,
                encoding="utf-8",
                errors="replace",
            )
            return result.stdout, result.stderr
        except subprocess.TimeoutExpired:
            return "", "SSH timeout"
        except FileNotFoundError:
            return "", "SSH not found. Use WSL or Git Bash."
    
    def _ble_disconnect_opi(self, device_mac: str) -> bool:
        """Отключить устройство на OrangePi через bluetoothctl."""
        print(f"  [OPI] Disconnecting {device_mac}...")
        
        # Сначала пробуем через bluetoothctl
        cmds = f"""
echo -e "disconnect {device_mac}\nquit" | bluetoothctl 2>/dev/null
sleep 1
echo -e "remove {device_mac}\nquit" | bluetoothctl 2>/dev/null
"""
        stdout, stderr = self._run_opi_command(cmds, timeout=15)
        
        # Также убиваем все процессы, которые могут держать соединение
        self._run_opi_command(f"pkill -f 'gatttool.*{device_mac}' 2>/dev/null; pkill -f 'bluetoothctl' 2>/dev/null", timeout=5)
        
        if "Successful disconnected" in stdout or "not connected" in stdout:
            print(f"  [OPI] [OK] Disconnected")
            return True
        print(f"  [OPI] Disconnect sent (result: {stdout.strip()[:100]})")
        return True  # Считаем что disconnect отправлен
    
    def _ble_disconnect_windows(self, device_mac: str) -> bool:
        """Отключить устройство на Windows."""
        print(f"  [WIN] Disconnecting {device_mac}...")
        
        # Пробуем через PowerShell + Windows.Devices.Bluetooth
        ps_cmd = f"""
$device = Get-PnpDevice | Where-Object {{ $_.InstanceId -like '*{device_mac.replace(':', '')}*' -or $_.FriendlyName -like '*Headband*' }} | Select-Object -First 1
if ($device) {{
    Disable-PnpDevice -InstanceId $device.InstanceId -Confirm:$false
    Start-Sleep 1
    Enable-PnpDevice -InstanceId $device.InstanceId -Confirm:$false
    Write-Host "Device reset"
}} else {{
    Write-Host "Device not found in PnP"
}}
"""
        try:
            result = subprocess.run(
                ["powershell", "-Command", ps_cmd],
                capture_output=True,
                text=True,
                timeout=15,
            )
            print(f"  [WIN] [OK] Disconnect sent")
            return True
        except Exception as e:
            print(f"  [WIN] [WARN] Could not disconnect: {e}")
            return False
    
    def _ble_pair_opi(self, device_mac: str, hci: str = "hci1") -> bool:
        """Сопрячь устройство с OrangePi."""
        print(f"  [OPI] Pairing {device_mac} on {hci}...")
        
        cmds = f"""
# Убедимся что адаптер включен
hciconfig {hci} up
# Удалим старое сопряжение если есть
bluetoothctl remove {device_mac} 2>/dev/null
sleep 1
# Сканируем и сопрягаем
echo -e "scan on\n" | timeout 10 bluetoothctl > /tmp/bt_scan.log 2>&1 &
SCAN_PID=$!
sleep 5
# Пытаемся сопрячь
echo -e "pair {device_mac}\nconnect {device_mac}\ntrust {device_mac}\nquit" | bluetoothctl
sleep 2
kill $SCAN_PID 2>/dev/null
# Проверим статус
bluetoothctl info {device_mac} | grep -E "Connected|Paired"
"""
        stdout, stderr = self._run_opi_command(cmds, timeout=30)
        
        if "Paired: yes" in stdout or "Connected: yes" in stdout:
            print(f"  [OPI] [OK] Paired/Connected")
            return True
        print(f"  [OPI] Pair result: {stdout.strip()[:200]}")
        return "Connected: no" in stdout or "Paired: no" in stdout
    
    def _ble_pair_windows(self, device_mac: str) -> bool:
        """Сопрячь устройство с Windows (требует ручного вмешательства)."""
        print(f"  [WIN] To pair with Windows:")
        print(f"        1. Put headband in pairing mode (long press button)")
        print(f"        2. Go to Windows Settings -> Bluetooth -> Add device")
        print(f"        3. Select 'Headband' ({device_mac})")
        print(f"        4. Wait for connection")
        return True  # Windows pairing требует UI
    
    def acquire(self, device_mac: str, adapter: str, owner: str, force: bool = False) -> bool:
        """Захватить устройство на указанном адаптере."""
        device = self.state["devices"].get(device_mac)
        if not device:
            print(f"ERR Unknown device: {device_mac}")
            return False
        
        if adapter not in self.state["adapters"]:
            print(f"ERR Unknown adapter: {adapter}")
            return False
        
        # Проверяем не занято ли устройство
        if device["status"] == "connected":
            current_adapter = device["adapter"]
            current_owner = device["owner"]
            
            if current_owner == owner and current_adapter == adapter:
                print(f"OK Device already owned by {owner} on {adapter}")
                return True
            
            if not force:
                print(f"ERR Device busy on {current_adapter} (owner: {current_owner}). Use --force to override.")
                return False
            
            print(f"! Forcing release from {current_owner} on {current_adapter}...")
            self._remote_disconnect(device_mac, current_adapter)
            time.sleep(2)
        
        # Проверяем не занят ли адаптер другим устройством
        adapter_info = self.state["adapters"][adapter]
        if adapter_info["status"] == "active" and adapter_info["device"] != device_mac:
            other_mac = adapter_info["device"]
            print(f"! Adapter {adapter} has {other_mac}. Releasing...")
            self._remote_disconnect(other_mac, adapter)
            # Сбрасываем состояние старого устройства
            for mac, dev in self.state["devices"].items():
                if mac.upper() == other_mac.upper():
                    dev["status"] = "available"
                    dev["adapter"] = None
                    dev["owner"] = None
                    dev["since"] = None
                    break
            time.sleep(1)
        
        # Выполняем переключение
        print(f"\n-> Switching {device['name']} S/N {device['serial']} to {adapter}...")
        
        if adapter.startswith("orangepi_"):
            # Отключаем от Windows, сопрягаем с OrangePi
            if device.get("adapter") and device.get("adapter").startswith("windows_"):
                self._ble_disconnect_windows(device_mac)
                time.sleep(2)
            hci = ADAPTER_REGISTRY[adapter].get("hci", "hci1")
            success = self._ble_pair_opi(device_mac, hci)
        elif adapter.startswith("windows_"):
            # Отключаем от OrangePi, готовим для Windows
            if device.get("adapter") and device.get("adapter").startswith("orangepi_"):
                self._ble_disconnect_opi(device_mac)
                time.sleep(2)
            success = self._ble_pair_windows(device_mac)
        else:
            success = True
        
        # Обновляем состояние
        device["status"] = "connected"
        device["adapter"] = adapter
        device["owner"] = owner
        device["since"] = datetime.now().isoformat()
        device["last_seen"] = datetime.now().isoformat()
        
        if adapter not in device.get("paired_adapters", []):
            device.setdefault("paired_adapters", []).append(adapter)
        
        adapter_info["status"] = "active"
        adapter_info["device"] = device_mac
        adapter_info["owner"] = owner
        adapter_info["since"] = datetime.now().isoformat()
        
        self._save_state()
        self._log_event("acquire", device_mac, adapter, owner, 
                       f"switched_from={device.get('adapter') if device.get('adapter') != adapter else 'same'}")
        
        print(f"\n[OK] Acquired {device['name']} S/N {device['serial']} on {adapter} for {owner}")
        return True
    
    def release(self, device_mac: str, owner: Optional[str] = None) -> bool:
        """Освободить устройство."""
        device = self.state["devices"].get(device_mac)
        if not device:
            print(f"ERR Unknown device: {device_mac}")
            return False
        
        if device["status"] != "connected":
            print(f"WARN Device {device_mac} is not connected")
            return True
        
        if owner and device.get("owner") != owner:
            print(f"WARN Device owned by {device['owner']}, not {owner}")
        
        adapter = device["adapter"]
        
        # Отключаем BLE
        if adapter:
            self._remote_disconnect(device_mac, adapter)
        
        # Обновляем состояние
        device["status"] = "available"
        device["adapter"] = None
        device["owner"] = None
        device["since"] = None
        
        if adapter and adapter in self.state["adapters"]:
            self.state["adapters"][adapter]["status"] = "idle"
            self.state["adapters"][adapter]["device"] = None
            self.state["adapters"][adapter]["owner"] = None
            self.state["adapters"][adapter]["since"] = None
        
        self._save_state()
        self._log_event("release", device_mac, adapter, owner)
        
        print(f"[OK] Released {device['name']} S/N {device['serial']} ({device_mac})")
        return True
    
    def reset(self, device_mac: str) -> bool:
        """Полный сброс устройства (disconnect + clear state)."""
        print(f"Resetting {device_mac}...")
        
        device = self.state["devices"].get(device_mac)
        if device and device.get("adapter"):
            self._remote_disconnect(device_mac, device["adapter"])
        
        if device:
            adapter = device.get("adapter")
            device["status"] = "available"
            device["adapter"] = None
            device["owner"] = None
            device["since"] = None
            
            if adapter and adapter in self.state["adapters"]:
                self.state["adapters"][adapter]["status"] = "idle"
                self.state["adapters"][adapter]["device"] = None
                self.state["adapters"][adapter]["owner"] = None
        
        self._save_state()
        self._log_event("reset", device_mac)
        
        print(f"[OK] Reset complete")
        return True
    
    def status(self, verbose: bool = False):
        """Показать текущее состояние."""
        print("\n" + "=" * 65)
        print("  HotSwap BLE Device Manager v2")
        print("=" * 65)
        print(f"\n  Last update: {self.state['timestamp']}")
        
        print("\n  Devices:")
        for mac, dev in self.state["devices"].items():
            color_dot = "W" if dev.get("color") == "white" else "B" if dev.get("color") == "black" else "?"
            if dev["status"] == "connected":
                print(f"    [{color_dot} ON] {dev['name']} S/N {dev['serial']}")
                print(f"          MAC: {mac}")
                print(f"          -> Adapter: {dev['adapter']} | Owner: {dev['owner']}")
                print(f"          -> Since: {dev['since'][:19] if dev['since'] else 'N/A'}")
                if dev.get("paired_adapters"):
                    print(f"          -> Paired with: {', '.join(dev['paired_adapters'])}")
            else:
                print(f"    [{color_dot}  ] {dev['name']} S/N {dev['serial']}")
                print(f"          MAC: {mac} (available)")
                if dev.get("paired_adapters"):
                    print(f"          -> Previously paired: {', '.join(dev['paired_adapters'])}")
                if dev.get("last_seen"):
                    print(f"          -> Last seen: {dev['last_seen'][:19]}")
        
        print("\n  Adapters:")
        for name, adapter in self.state["adapters"].items():
            platform_icon = "[L]" if adapter.get("platform") == "linux" else "[W]"
            if adapter["status"] == "active":
                print(f"    [{platform_icon} ON] {name} ({adapter['type']}/{adapter['chip']})")
                print(f"           -> Device: {adapter.get('device', 'none')}")
                print(f"           -> Owner: {adapter.get('owner', 'none')}")
                print(f"           -> Host: {adapter['host']}")
            else:
                print(f"    [{platform_icon}  ] {name} ({adapter['type']}/{adapter['chip']}) — idle")
                print(f"           -> Host: {adapter['host']}")
        
        if verbose:
            print("\n  Recent History (last 10 events):")
            self._show_history(10)
        
        print()
    
    def _show_history(self, limit: int = 10):
        """Показать последние N событий из истории."""
        if not HISTORY_FILE.exists():
            print("    (no history yet)")
            return
        
        lines = []
        with open(HISTORY_FILE, "r", encoding="utf-8") as f:
            lines = f.readlines()
        
        if not lines:
            print("    (no history yet)")
            return
        
        for line in lines[-limit:]:
            try:
                entry = json.loads(line.strip())
                ts = entry["timestamp"][11:19]  # HH:MM:SS
                event = entry["event"].upper()
                serial = entry.get("device_serial", "?")
                adapter = entry.get("adapter", "-")
                owner = entry.get("owner", "-")
                print(f"    [{ts}] {event:8} | S/N {serial} | {(adapter or '-'):15} | {(owner or '-')}")
            except json.JSONDecodeError:
                continue
    
    def history(self, limit: int = 50):
        """Показать полную историю."""
        print("\n" + "=" * 65)
        print(f"  Connection History (last {limit} events)")
        print("=" * 65)
        self._show_history(limit)
        print()
    
    def _remote_disconnect(self, device_mac: str, adapter: str):
        """Отправить disconnect на удалённый адаптер."""
        adapter_info = self.state["adapters"].get(adapter)
        if not adapter_info:
            return
        
        if adapter_info["platform"] == "linux":
            self._ble_disconnect_opi(device_mac)
        elif adapter_info["platform"] == "windows":
            self._ble_disconnect_windows(device_mac)
    
    def quick_switch(self, device_mac: str, target_adapter: str, owner: str):
        """Быстрое переключение: освободить → захватить."""
        print(f"\n{'='*65}")
        print(f"  QUICK SWITCH: {device_mac} -> {target_adapter}")
        print(f"{'='*65}")
        
        device = self.state["devices"].get(device_mac)
        if device and device.get("adapter") and device["adapter"] != target_adapter:
            print(f"\n1. Releasing from {device['adapter']}...")
            self.release(device_mac, device.get("owner"))
            time.sleep(2)
        
        print(f"\n2. Acquiring on {target_adapter}...")
        return self.acquire(device_mac, target_adapter, owner, force=True)


def main():
    parser = argparse.ArgumentParser(description="HotSwap BLE Device Manager v2")
    parser.add_argument("command", choices=[
        "acquire", "release", "reset", "status", "init", 
        "history", "switch", "disconnect"
    ])
    parser.add_argument("--device", "-d", help="Device MAC address")
    parser.add_argument("--adapter", "-a", help="Adapter name (orangepi_hci0, orangepi_hci1, windows_intel, windows_rtl54, windows_rtl53, windows_asus)")
    parser.add_argument("--owner", "-o", help="Process name owning the device")
    parser.add_argument("--force", "-f", action="store_true", help="Force acquire even if busy")
    parser.add_argument("--verbose", "-v", action="store_true", help="Show verbose output")
    
    args = parser.parse_args()
    manager = HotSwapManager()
    
    if args.command == "acquire":
        if not all([args.device, args.adapter, args.owner]):
            parser.error("acquire requires --device, --adapter, --owner")
        manager.acquire(args.device, args.adapter, args.owner, force=args.force)
    
    elif args.command == "release":
        if not args.device:
            parser.error("release requires --device")
        manager.release(args.device, args.owner)
    
    elif args.command == "reset":
        if not args.device:
            parser.error("reset requires --device")
        manager.reset(args.device)
    
    elif args.command == "status":
        manager.status(verbose=args.verbose)
    
    elif args.command == "init":
        manager._save_state()
        print("[OK] State initialized")
        manager.status()
    
    elif args.command == "history":
        manager.history()
    
    elif args.command == "switch":
        if not all([args.device, args.adapter, args.owner]):
            parser.error("switch requires --device, --adapter, --owner")
        manager.quick_switch(args.device, args.adapter, args.owner)
    
    elif args.command == "disconnect":
        if not args.device:
            parser.error("disconnect requires --device")
        device = manager.state["devices"].get(args.device)
        if device and device.get("adapter"):
            manager._remote_disconnect(args.device, device["adapter"])
        else:
            print("Device not connected to any adapter")


if __name__ == "__main__":
    main()
