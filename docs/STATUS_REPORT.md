# Neiry Headband Pro — System Status Report

**Date:** 2026-04-25
**Branch:** restructure/monorepo
**CLI Version:** v1.1.0

---

## 1. What Works 100% (Verified)

### 1.1 BLE Connection & Discovery (Windows + OrangePi)
| Feature | Status | Evidence |
|---------|--------|----------|
| Device scan | ✅ | `webbluetooth` finds Headband on Windows; `bleak` on OrangePi |
| Connect to Headband | ✅ | GATT connect successful |
| GATT service discovery | ✅ | All 6 services + Nordic DFU discovered |
| Read battery level | ✅ | Characteristic 0x0016 returns 0-100% |
| MTU negotiation | ✅ | MTU=247 confirmed |

### 1.2 EEG Data Streaming (Windows CLI — FIXED)
| Feature | Status | Evidence |
|---------|--------|----------|
| Subscribe to EEG notify | ✅ | `startNotifications(0x0018)` works |
| Receive EEG packets | ✅ | 108-byte packets @ ~30 pkt/sec |
| Parse EEG data | ✅ | 8 frames × 4 channels per packet = 32 samples |
| Counter tracking | ✅ | 4-byte **little-endian** counter, shifted by 3 |
| Packet loss detection | ✅ | Timestamp-based gap detection works |
| Scale to microvolts | ✅ | `scaleToUV()` with voltageRange=2.4V, gain=16 |
| All frames parsed | ✅ | Previously only last frame was kept — now all 8 |

**Critical fix:** Data is **little-endian** (not big-endian as documented). Counter and samples both use little-endian format on device 822058.

### 1.3 Command Protocol
| Feature | Status | Evidence |
|---------|--------|----------|
| Write commands to 0x001D | ✅ | `writeValueWithResponse` with startup sequence |
| StartSignal (0x03) | ✅ | EEG streaming starts |
| StopSignal (0x02) | ✅ | EEG streaming stops |
| StartResist (0x04) | ✅ | Resistance/impedance mode starts |
| PowerDown (0x01) | ✅ | Device goes to low power |
| GoIdle (0x02) | ✅ | Device returns to idle |
| Settings packet | ✅ | 14-byte packet `08 01 03 01...` sent before StartSignal |

### 1.4 Resistance/Impedance
| Feature | Status | Evidence |
|---------|--------|----------|
| Start resistance mode | ✅ | `StartResist` command accepted |
| Read impedance values | ✅ | `parseImpedanceData()` decodes 4× int32 LE values |
| Convert to kOhm | ✅ | `valueKohm = raw / 1000.0` |

### 1.5 MEMS Data (Verified via OrangePi)
| Feature | Status | Evidence |
|---------|--------|----------|
| MEMS notify characteristic | ✅ | Handle 0x0023 (UUID 7e400005) |
| Packet format | ✅ | 100 bytes = 4-byte LE counter + 8×12-byte samples |
| Sample structure | ✅ | 3× int16 LE (accel X/Y/Z) + 3× int16 LE (gyro X/Y/Z) |
| Sample rate | ✅ | 250 Hz (8 samples per packet = ~31.25 packets/sec) |

### 1.6 Infrastructure
| Feature | Status | Evidence |
|---------|--------|----------|
| HotSwap Protocol v2 | ✅ | JSON state machine, SSH control, history logging |
| OrangePi SSH access | ✅ | paramiko connects, bleak works |
| ETW capture (Windows) | ✅ | `netsh trace` works without admin |
| CLI diagnostics | ✅ | `--diagnose`, `--diagnose-device`, `--test-single` modes |
| Connection history | ✅ | JSONL logging with stats |
| Process manager | ✅ | `--status`, `--kill-stale`, `--release` flags |
| Monorepo structure | ✅ | `apps/cli/src/core/`, `tools/`, `legacy/` separated |

---

## 2. What Partially Works / Needs Work

### 2.1 PPG / LED Activation
| Feature | Status | Notes |
|---------|--------|-------|
| PPG data characteristic | ✅ Found | Handle 0x001F (UUID 7e400004) |
| PPG notify subscribe | ✅ Works | `start_notify(0x001F)` succeeds |
| LED turn ON | ❌ NOT WORKING | All command formats tested, none activate LED |
| SDK activates LED | ✅ Confirmed | `clCCardio_Create() + start()` = LED ON |
| ETW packet identified | ⚠️ Misleading | `0x0B2007004C023C000001` triggers Invalid Handle |

**Blocker:** Cannot activate PPG LED without SDK. Need fresh ETW capture analysis.

### 2.2 SDK ctypes
| Feature | Status | Notes |
|---------|--------|-------|
| DLL loading | ⚠️ Issue | `CapsuleClient.dll` is .NET assembly, not native |
| ctypes interface | ❌ Broken | `clCGet_Version` not found — wrong approach |
| SDK works via official app | ✅ Confirmed | Capsule v2.0.40 GUI works |

**Blocker:** Need pythonnet or COM to interface with .NET DLL.

### 2.3 Multi-Device Stability
| Feature | Status | Notes |
|---------|--------|-------|
| 1 device × 20 min | ✅ Stable | Baseline confirmed |
| 2 devices × 20 min | 🟡 Partial | Synchronous reconnects ~23s interval |
| 3 devices × 20 min | 🔴 Unstable | Device 822204 failed at 7 min (low battery 4%) |
| Separate adapters | ❌ Not tested | Realtek BT5.4 DOA, ASUS BT500 incompatible |

**Hypothesis:** Windows BLE stack has limitations with multiple simultaneous connections. Connection parameters may conflict.

---

## 3. What Does NOT Work

| Feature | Reason |
|---------|--------|
| PPG LED activation via CLI | Unknown command format/sequence |
| SDK ctypes automation | DLL is .NET assembly, not native |
| BLED112 sniffer | No programmer to flash sniffer firmware |
| USBPcap | Driver not loading |
| Realtek BT5.4 (0BDA:A728) | Code 31 — DOA/defective, expired driver cert, generic driver also fails |
| ASUS BT500 (×3) | Code 31 on Windows 11 24H2 — all 3 units |

---

## 4. GATT Characteristic Map (Confirmed)

| Handle | UUID | Properties | Purpose | Status |
|--------|------|------------|---------|--------|
| 0x0018 | 7e400002 | read, notify | Battery/Status | ✅ Works |
| 0x001C | 7e400003 | write | Command (declaration) | — |
| 0x001D | 7e400003 | write | Command (value) | ✅ Works |
| 0x001F | 7e400004 | notify | **EEG Data** | ✅ Works (108 bytes, 8 frames) |
| 0x0023 | 7e400005 | notify | MEMS Data | ✅ Works |
| 0x0027 | 7e400007 | notify | Unknown | ⚠️ Not tested |
| 0x002B | 7e400008 | notify | Unknown | ⚠️ Not tested |
| 0x0030 | 8ec90003 | write, indicate | Nordic DFU | ✅ Works |

**Note:** EEG data comes via 7e400004 (handle 0x001F, not 7e400002 as initially thought). 7e400002 returns 4-byte status packets.

---

## 5. EEG Packet Format (Confirmed)

```
108 bytes total:
  [0-3]   4-byte little-endian counter (>> 3 for packet number)
  [4-16]  Frame 1: 0x00 marker + 4×3-byte signed24 samples (O1, T3, T4, O2)
  [17-29] Frame 2: same
  ...
  [97-107] Frame 8: same

Sample rate: 250 Hz
Frames per packet: 8
Samples per packet: 32 (8 frames × 4 channels)
Packets per second: ~30
Effective sample rate: ~250 Hz (30 × 8 = 240, close to 250)

Endianness: LITTLE-ENDIAN for both counter and samples
Scaling: µV = signed24 × (2.4 / 8388607) × (1e6 / 16)
```

---

## 6. Critical Fixes Applied

### Fix 1: Notify Listener Order
**Problem:** `addEventListener` was called AFTER `startNotifications()`, causing missed events.
**Solution:** Setup listener BEFORE calling `startNotifications()`.

### Fix 2: Little-Endian Parser
**Problem:** Parser used big-endian for counter and samples (per documentation).
**Solution:** Changed to little-endian — device 822058 sends little-endian data.

### Fix 3: Multi-Frame Packet Parsing
**Problem:** Only the last of 8 frames was kept (overwritten in loop).
**Solution:** `parseEEGData` now returns `EEGPoint[]` with all frames and interpolated timestamps.

### Fix 4: Missing Callbacks in Test Mode
**Problem:** `test-single` mode created `DeviceManager` without `onNotifyRaw`/`onEEGData` callbacks.
**Solution:** Added callbacks to count and log packets.

### Fix 5: Monorepo Restructure
**Problem:** All code was in flat `apps/cli/src/` directory.
**Solution:** Separated into `core/` (production), `tools/` (diagnostics), `legacy/` (deprecated).

---

## 7. Code Locations

### Production Code (`apps/cli/src/core/`)
| File | Purpose |
|------|---------|
| `index.ts` | Main CLI entry point |
| `device-manager.ts` | BLE GATT operations |
| `eeg-collector.ts` | CSV + LSL data collection |
| `connection-orchestrator.ts` | Multi-device connection logic |
| `connection-watchdog.ts` | Connection health monitoring |
| `lsl-exporter.ts` | LSL bridge spawner |
| `osc-battery.ts` | Battery/status OSC sender |
| `process-manager.ts` | Process lock and lifecycle |
| `diagnostics.ts` | System diagnostics |

### Shared Package (`packages/neiry-ble-core/src/`)
| File | Purpose |
|------|---------|
| `protocol.ts` | UUIDs, commands, constants |
| `parser.ts` | BLE packet → EEG samples |
| `types.ts` | TypeScript interfaces |
| `config.ts` | Default configuration |

### Tools (`apps/cli/src/tools/`)
| Subdir | Files | Purpose |
|--------|-------|---------|
| `diagnostic/` | `stress-test.ts`, `mode-explorer.ts`, `raw-dump.ts`, `signal-generator.py` | Signal generators, test bridges, stress tests |
| `development/` | `ble-discovery.ts`, `packet-analyzer.ts`, `osc-splitter.py` | BLE discovery, packet analyzers, OSC splitters |
| `hotswap/` | `hotswap.py`, `lib/*.py` | Multi-adapter device management |
| `opi-sniffer/` | `opi-capture-*.ts`, `sdk-runner.ts`, `analyze.py` | OrangePi BLE capture and decode |

---

## 8. Next Steps Priority

### Immediate (working now)
1. ✅ **EEG streaming on Windows** — fully working via Intel Bluetooth (2 devices max stable)
2. ✅ **3-device parallel streaming** — 30-second test successful; 20-min has reconnects
3. ✅ **MEMS streaming** — format decoded
4. ✅ **Resistance/Impedance** — command works
5. ✅ **Battery monitoring** — simple read
6. ✅ **HotSwap v4 mode-aware** — power_state, led_state, ble_state, bonded_to tracking

### Requires investigation
7. ❓ **PPG LED activation** — Phase 5 ETW capture analysis
8. ❓ **SDK .NET interface** — use pythonnet instead of ctypes
9. ❓ **3+ device support** — need additional working adapter (Realtek BT5.4 DOA, ASUS BT500 incompatible)
10. ❓ **Watchdog tuning** — prevent false reconnects in multi-device mode

---

## 9. Quick Test Commands

### Windows (verified working)
```bash
cd apps/cli

# Test single device (scan → connect → stream → stop)
npx tsx src/core/index.ts --test-single

# Auto-collect with CSV output
npx tsx src/core/index.ts --auto --duration 60

# Diagnose system
npx tsx src/core/index.ts --diagnose

# Check process status
npx tsx src/core/index.ts --status

# Kill stale processes
npx tsx src/core/index.ts --kill-stale

# Release for SDK handover
npx tsx src/core/index.ts --release
```

### OrangePi
```bash
# Connect and read battery
python3 /tmp/test_status.py

# HotSwap status
python apps/cli/src/tools/hotswap/hotswap.py status

# Switch device to Windows
python apps/cli/src/tools/hotswap/hotswap.py switch -d FC:E3:27:DF:34:61 -a windows_usb -o "cli_test"
```

---

## 10. Test Results

```
Windows CLI test (2026-04-23):
  Device: Headband 822058 (FC:E3:27:DF:34:61)
  Adapter: Intel Wireless Bluetooth (USB\VID_8087&PID_0026)
  Battery: 1%
  
  10-second EEG collection:
    Packets received: 299
    Samples per packet: 32 (8 frames × 4 channels)
    Total samples: ~9568
    Sample rate: ~250 Hz
    
  Note: Values are "noise" (~±200000 µV) because device is on table,
  not on head. Real EEG will show ±50-100 µV when electrodes contact skin.
```

---

*Report version: 2026-04-25*
*Project: neiry-hyperscan-webapp @ restructure/monorepo*
