# BLED112 Windows Prototype — Research Report

**Date:** 2026-04-24  
**Branch:** `restructure/monorepo`  
**Status:** ❌ **Abandoned** — BLED112 on Windows not viable for production without significant effort

---

## Objective

Evaluate Silicon Labs BLED112 (Bluegiga BLE112 USB dongle) as a production-grade alternative to Windows 11 24H2 Bluetooth stack for multi-device Neiry EEG streaming.

**Motivation:** Windows 11 24H2 BLE scheduler causes synchronous reconnects (~23s intervals) with 2+ devices. BLED112 promises deterministic latency and up to 4 simultaneous central connections via BGAPI protocol.

---

## Hardware

| Component | Specs |
|-----------|-------|
| **Dongle** | BLED112 (Silicon Labs / Bluegiga) |
| **Chip** | TI CC2540 |
| **Interface** | USB CDC (virtual COM port) |
| **VID:PID** | `2458:0001` |
| **Protocol** | BGAPI (binary protocol over UART) |
| **Serial Port** | COM3 |

---

## Test Results

### ✅ What Worked

| Test | Result | Notes |
|------|--------|-------|
| USB enumeration | ✅ | Detected as "Silicon Labs CP210x USB to UART Bridge (COM3)" |
| pygatt import | ✅ | `pygatt 5.0.0` installed |
| BGAPIBackend start/stop | ✅ | Adapter initializes cleanly |
| BLE scan | ✅ | Discovers all nearby devices including Neiry Headbands |
| Connect with `address_type=random` | ✅ | Successfully connects to `C3:D3:02:0E:6A:A8` |
| RSSI read | ✅ | Returns signal strength (-66 dBm) |

### ❌ What Failed

| Test | Result | Symptom |
|------|--------|---------|
| `discover_characteristics()` | ❌ **Hangs indefinitely** | Process never returns |
| `subscribe()` by UUID | ❌ **Hangs indefinitely** | Process never returns |
| `subscribe_handle()` | ❌ **Not tested** — blocked by discovery hang |
| EEG streaming | ❌ **Not achieved** | Cannot reach streaming stage |

### 🔍 Root Cause Analysis

The hang occurs during GATT discovery — BLED112's BGAPI firmware appears unable to handle Neiry's GATT table efficiently. Possible causes:

1. **MTU limitation** — BLED112 firmware may not support modern BLE MTU sizes
2. **GATT table size** — Neiry exposes many characteristics; BGAPI slow to enumerate
3. **pygatt BGAPI backend stability** — Known to be less robust than GATTTool backend
4. **Firmware age** — BLED112 firmware may predate BLE 5.0 features used by Neiry

---

## Code Artifacts

### Prototype Script

`apps/cli/src/tools/bled112-collector.py` — Standalone Python prototype

```
Usage:
  python bled112-collector.py --scan
  python bled112-collector.py --connect <MAC> --duration <seconds>
  python bled112-collector.py --auto --max-devices 3 --duration 1800
```

**Key finding:** Connection requires `address_type=pygatt.BLEAddressType.random` (not public).

### Architecture Sketch

```
Neiry CLI (TypeScript) → BLEAdapter interface → BLED112Adapter
                                    │
                                    └─→ Python bridge (bled112-bridge.py)
                                            │
                                            └─→ pygatt BGAPIBackend → COM3 → BLED112
```

---

## Comparison: BLED112 vs Windows BLE

| Aspect | Windows BLE (Intel) | BLED112 (BGAPI) |
|--------|--------------------|-----------------|
| **3+ devices** | ⚠️ Possible, scheduler issues | ❌ Could not validate (hang) |
| **Stability 20+ min** | ⚠️ Synchronous reconnects observed | ❌ Not tested |
| **Latency jitter** | ⚠️ Variable (OS-dependent) | ✅ Theoretical advantage |
| **Connection params** | ❌ No control | ✅ Full control (if working) |
| **Implementation** | ✅ Works out of box | ❌ Requires custom bridge |
| **Maintenance** | ✅ Standard Windows | ⚠️ Legacy hardware |

---

## Decision

**BLED112 on Windows is NOT viable for production** without:
- Firmware update via DFUTool (untested)
- Significant pygatt/BGAPI debugging (high effort, uncertain outcome)
- Alternative library (e.g., raw BGAPI implementation)

**Recommended path:** Use BLED112 on **Linux** (OrangePi) where GATTTool backend is stable, or purchase modern USB BLE dongle with Windows HCI support.

---

## References

- [Suresh Joshi — BLED112 Virtual COM Port Stops Working](https://sureshjoshi.com/embedded/bled112-virtual-com-stops-working)
- [pygatt documentation](https://github.com/peplin/pygatt)
- [Silicon Labs BLED112 datasheet](https://www.silabs.com/wireless/bluetooth/bluegiga-low-energy-legacy-modules/device.bled112)
- Neiry Windows 24H2 BLE issues: `docs/ops/session-analysis-2026-04-23.md`
