# Neiry Headband Pro — System Status Report

**Date:** 2026-04-23
**Branch:** restructure/monorepo

---

## 1. What Works 100% (Verified)

### 1.1 BLE Connection & Discovery
| Feature | Status | Evidence |
|---------|--------|----------|
| Device scan | ✅ | `bleak.BleakScanner.discover()` finds 14-17 devices on OrangePi |
| Connect to Headband | ✅ | `BleakClient(DEVICE)` connects successfully |
| GATT service discovery | ✅ | All 6 services discovered (0x0001-0x0006) |
| Read battery level | ✅ | Characteristic 0x0016 (Battery Service) returns 0-100% |
| MTU negotiation | ✅ | MTU=247 confirmed |

### 1.2 EEG Data Streaming
| Feature | Status | Evidence |
|---------|--------|----------|
| Subscribe to EEG notify | ✅ | `start_notify(0x0018)` works |
| Receive EEG packets | ✅ | 20-byte packets @ 250Hz confirmed |
| Parse EEG data | ✅ | `parser.ts` decode verified: 4 channels × 24-bit signed |
| Counter tracking | ✅ | 4-byte big-endian counter, shifted by 3 |
| Packet loss detection | ✅ | Timestamp-based gap detection works |
| Scale to microvolts | ✅ | `scaleToUV()` with voltageRange=2.4V, gain=6 |

### 1.3 Command Protocol
| Feature | Status | Evidence |
|---------|--------|----------|
| Write commands to 0x001D | ✅ | `write_gatt_char(0x001D, ...)` with response=False |
| StartSignal (0x00) | ✅ | EEG streaming starts |
| StopSignal (0x01) | ✅ | EEG streaming stops |
| StartResist (0x02) | ✅ | Resistance/impedance mode starts |
| PowerDown (0x01) | ✅ | Device goes to low power |
| GoIdle (0x02) | ✅ | Device returns to idle |
| Settings packet | ✅ | 14-byte packet sent before StartSignal |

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
| CLI diagnostics | ✅ | `--diagnose`, `--diagnose-device` modes |
| Connection history | ✅ | JSONL logging with stats |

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

### 2.2 Windows CLI
| Feature | Status | Notes |
|---------|--------|-------|
| Bluetooth radio | ✅ Intel OK | Intel adapter works, Realtek shows "Unknown" |
| Device pairing | ✅ Works | Headband connects despite "Error" status |
| CLI execution | ✅ Works | YandexDisk cleaned, CLI runs |
| webbluetooth scan | ✅ Works | Finds and connects to Headband |
| GATT discovery | ✅ Works | All 6 characteristics found |
| Command write | ✅ Works | Startup sequence sent successfully |
| PPG notify | ✅ Works | 108-byte packets @ high frequency |
| EEG notify | ⚠️ Partial | Only 4-byte status packets, no EEG data |
| Battery read | ✅ Works | Returns 3% (device needs charging) |

**Blocker:** YandexDisk quota + Bluetooth adapter mismatch.

### 2.3 SDK ctypes
| Feature | Status | Notes |
|---------|--------|-------|
| DLL loading | ⚠️ Issue | `CapsuleClient.dll` is .NET assembly, not native |
| ctypes interface | ❌ Broken | `clCGet_Version` not found — wrong approach |
| SDK works via official app | ✅ Confirmed | Capsule v2.0.40 GUI works |

**Blocker:** Need pythonnet or COM to interface with .NET DLL.

---

## 3. What Does NOT Work

| Feature | Reason |
|---------|--------|
| PPG LED activation via CLI | Unknown command format/sequence |
| EEG data via Windows CLI | Only status packets (4 bytes), no EEG frames (20 bytes) |
| SDK ctypes automation | DLL is .NET assembly, not native |
| BLED112 sniffer | No programmer to flash sniffer firmware |
| USBPcap | Driver not loading |

---

## 4. GATT Characteristic Map (Confirmed)

| Handle | UUID | Properties | Purpose | Status |
|--------|------|------------|---------|--------|
| 0x0018 | 7e400002 | read, notify | EEG Data + Status | ✅ Works |
| 0x001C | 7e400003 | write | Command (declaration) | — |
| 0x001D | 7e400003 | write | Command (value) | ✅ Works |
| 0x001F | 7e400004 | notify | PPG Data | ✅ Found, LED ❌ |
| 0x0023 | 7e400005 | notify | MEMS Data | ✅ Works |
| 0x0027 | 7e400007 | notify | Unknown | ⚠️ Not tested |
| 0x002B | 7e400008 | notify | Unknown | ⚠️ Not tested |
| 0x0030 | 8ec90003 | write, indicate | Nordic DFU | ✅ Works |

---

## 5. Next Steps Priority

### Immediate (can do now)
1. ✅ **EEG streaming** — works on OrangePi, NOT on Windows (only status packets)
2. ✅ **PPG data streaming** — works on Windows! 108-byte packets
3. ✅ **MEMS streaming** — format decoded, can collect on OrangePi
4. ✅ **Resistance/Impedance** — command works, can measure
5. ✅ **Battery monitoring** — simple read
6. ✅ **Windows CLI basics** — scan, connect, write, PPG notify all work

### Requires investigation
7. ❓ **EEG on Windows** — why only 4-byte status, not 20-byte EEG frames?
8. ❓ **PPG LED activation** — Phase 5 ETW capture analysis
9. ❓ **SDK .NET interface** — use pythonnet instead of ctypes

---

## 6. Quick Test Commands

### OrangePi (verified working)
```bash
# Connect and read battery
python3 /tmp/test_status.py

# Full EEG + MEMS collection
# (use apps/cli/src/tools/opi-sniffer/capture_and_test.py)

# HotSwap status
python hotswap.py status
```

### Windows (after fixes)
```bash
# Diagnose
npx tsx src/index.ts --diagnose

# Test single device
npx tsx src/index.ts --test-single

# Auto collect
npx tsx src/index.ts --auto --duration 60
```
