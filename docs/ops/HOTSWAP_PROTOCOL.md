# HotSwap Protocol v3

> **Version:** 3.0  
> **Date:** 2026-04-23  
> **Status:** Production-ready

---

## Overview

HotSwap v3 — модульная система управления BLE-гарнитурами Neiry Headband Pro между Windows (SDK/CLI) и OrangePi (CLI). Поддерживает динамическое обнаружение адаптеров, аудит сети, auto-reconciliation и полную историю подключений.

## Architecture (Unix-way)

```
hotswap.py              # CLI entry point (~350 lines)
lib/
├── config.py           # HOTSWAP_CONFIG.json (dot-notation get/set)
├── state.py            # HOTSWAP_STATE.json persistence
├── history.py          # Append-only JSONL event log
├── remote.py           # SSH (OrangePi) + PowerShell (Windows)
├── scanner.py          # Hardware detection
├── auditor.py          # Network audit + auto-fix
├── _win_scan.ps1       # PS: adapter detection
├── _win_dev_scan.ps1   # PS: device discovery
└── _win_disconnect.ps1 # PS: BLE disconnect
```

## Commands

```bash
# Device management
python hotswap.py acquire -d <MAC> -a <adapter> -o <owner>
python hotswap.py release -d <MAC>
python hotswap.py switch  -d <MAC> -a <adapter> -o <owner>
python hotswap.py reset   -d <MAC>

# Status & history
python hotswap.py status [-v]
python hotswap.py history

# Network audit
python hotswap.py audit              # Show discrepancies
python hotswap.py audit --fix        # Apply safe fixes
python hotswap.py audit --fix-all    # Apply all fixes

# Discovery
python hotswap.py discover           # Scan for new devices/adapters

# Configuration
python hotswap.py config             # Show full config
python hotswap.py config --get opi.host
python hotswap.py config --set opi.host=192.168.88.21
python hotswap.py config --set audit.stale_timeout_minutes=60
```

## Device Registry

| S/N | MAC | Color | Status |
|-----|-----|-------|--------|
| 822058 | FC:E3:27:DF:34:61 | White | ✅ Validated |
| 821654 | C0:33:3E:E4:E5:1C | Black | ✅ Validated |
| 822204 | C1:CE:E2:E5:3B:A8 | New | ✅ Validated |

## Adapter Registry

| Name | Type | Chip | Host | Status |
|------|------|------|------|--------|
| orangepi_hci0 | USB | Realtek BT5.3 | 192.168.88.20 | ✅ Active |
| orangepi_hci1 | UART | Spreadtrum BT5.0 | 192.168.88.20 | ✅ Active |
| windows_intel | Integrated | Intel AX201 BT5.2 | localhost | ✅ Active |
| windows_rtl54 | USB | Realtek BT5.4 | localhost | ❌ Error |
| windows_rtl53 | USB | Realtek BT5.3 | localhost | ❓ Unknown |
| windows_asus | USB | Realtek BT5.0 (ASUS) | localhost | ❌ Error |

## Edge Cases Handled

| Scenario | Detection | Action |
|----------|-----------|--------|
| USB dongle moved Windows ↔ OrangePi | `audit` → adapter missing | Mark `detached`, suggest check |
| OrangePi IP changed | SSH timeout | `config --set opi.host=<new>` |
| Windows reboot | Stale BLE state | `audit --fix` → reset device |
| hci numbering changed | MAC mismatch | `audit --fix` → remap hci |
| New adapter discovered | Unknown hci/MAC | `discover` / `audit` → add |
| New device discovered | Unknown MAC | `discover` → show as [NEW] |
| Device battery/sleep | BLE disconnected | `audit --fix` → reset state |

## Validation Results

### Device 822204 (C1:CE:E2:E5:3B:A8)
- **SDK Match:** Exact (profile 822058)
- **BLE Services:** 3/3 found
- **Battery:** 38-40%
- **EEG Streaming:** 250 Hz, 4 channels (O1, O2, T3, T4)
- **Health Score:** 100/100

## Changelog

### v3.0 (2026-04-23)
- Modular architecture (lib/)
- Network audit with auto-fix
- Dynamic adapter discovery
- External config file
- PowerShell script files for Windows

### v2.1 (2026-04-23)
- Multi-adapter registry (6 adapters)
- Generic adapter switching
- Unicode fixes for Windows CP1251

### v2.0 (2026-04-21)
- State machine with JSON persistence
- SSH remote control of OrangePi
- Connection history
- Mutex + force override
