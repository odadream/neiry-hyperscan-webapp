# Agent Instructions for Neiry Hyperscan WebApp

## Bluetooth Device Management Rules

### Rule 1: Windows Bluetooth Stack Behavior
- Windows allows only ONE active BLE connection per device at a time
- If device was connected via CLI (webbluetooth/SimpleBLE), SDK (Capsule DLL) cannot see it
- If device was connected via SDK, CLI cannot see it
- **Solution**: Always disconnect from one before using the other

### Rule 2: Device Discovery Sequence
1. Ensure device is powered ON (short press button, LED should be solid or blinking slowly)
2. Ensure NO other process holds the connection:
   - Check: `Get-Process | Where-Object { $_.ProcessName -match "Capsule|node|tsx" }`
   - Kill any hanging processes
3. If device was just disconnected, wait 3-5 seconds before reconnecting
4. If device still not found, power cycle it (long press to turn off, short press to turn on)

### Rule 3: CLI ↔ SDK Switching Protocol
```
CLI → SDK:
  1. Stop CLI streaming (send 0x02 idle command)
  2. Disconnect CLI (gatt.disconnect())
  3. Wait 3 seconds
  4. Run SDK script

SDK → CLI:
  1. SDK: device.stop()
  2. SDK: device.disconnect()
  3. Wait for disconnect event (up to 10 seconds)
  4. Wait 3 seconds
  5. Run CLI tool
```

### Rule 4: Device State After Disconnect
- After CLI disconnect: device stays powered on, ready for reconnection
- After SDK disconnect: same, but may take longer to advertise
- If device shows 0 services on reconnect: it's still paired elsewhere, power cycle needed

### Rule 5: Multiple Devices
- Two devices on table: S/N 821654 (MAC c0:33:3e:e4:e5:1c) and S/N 822058 (MAC fc:e3:27:df:34:61)
- Both have identical protocol behavior
- Can test on either; default to fc:e3 if not specified

## PPG/MEMS Hunt Results (2026-04-21)

### ✅ CONFIRMED FINDINGS

#### LED Activation Requirements (SDK)
| Test | Cardio | MEMS | start() | LED |
|------|--------|------|---------|-----|
| Cardio + MEMS + start | BEFORE connect | BEFORE connect | YES | ✅ ON |
| MEMS only | NO | BEFORE connect | YES | ❌ OFF |
| Cardio only | BEFORE connect | NO | YES | ✅ ON |
| Cardio without start | BEFORE connect | NO | NO | ❌ OFF |
| Cardio AFTER start | AFTER start | NO | YES | ❌ OFF |

**CRITICAL: Cardio must be created BEFORE start() for LED to turn on!**

#### PPG Data Flow
- PPG raw data comes through `clCCardio_SetOnPPGDataEvent` callback
- Sample rate: 100 Hz
- Values when device on table: ~1845-1851 (baseline), first packet ~29770
- Total samples in 15s: ~1408

#### SDK Capabilities Readout
```
EEG=250Hz, PPG=100Hz, MEMS=250Hz
PPG IR amplitude=0, PPG Red amplitude=42
```
- `RED=42` is NOT physical LED brightness — it's signal amplitude/readiness
- Physical LED requires BOTH Cardio object + start()

#### Mode Changes (SDK with Cardio)
- After connect: MODE=7 (Unknown) — before start
- After start: MODE=2 (SignalAndResist)
- After stop: MODE=7 → MODE=0 (Resistance)
- No mode 5 (StartPPG) observed!

### ❌ CLI FAILURES
- Commands 0x04, 0x05, 0x06, 0x07 — do NOT turn on LED
- Subscribing to ALL characteristics (0x0002, 0x0004, 0x0005, 0x0007, 0x0008) — LED stays OFF
- Various settings packet modifications — no effect on LED

### 🔍 HYPOTHESIS: SDK uses BLE-level difference
SDK (via Windows Bluetooth API) likely does something CLI cannot replicate:
1. **Pairing/Bonding** with LTK (Long Term Key)
2. **MTU negotiation** (larger than default 23 bytes)
3. **Connection parameters** (specific interval/latency/timeout)
4. **Hidden write** during connection setup

### NEXT STEP: BLE Sniffer Required
To find exact BLE bytes, need:
- Windows ETW Bluetooth tracing (requires ADMIN privileges)
- OR hardware BLE sniffer
- OR Android HCI snoop log

## Protocol Decoded So Far

### Service: 7e400001-b534-f393-68a9-e50e24dcca95
| Char | UUID | Properties | Data | Status |
|------|------|-----------|------|--------|
| Battery | ...0002 | read, notify | 4 bytes | Decoded |
| Commands | ...0003 | write | 1 byte | Confirmed |
| EEG | ...0004 | notify | 108 bytes | Fully decoded |
| Resistance | ...0005 | notify | 20 bytes | Decoded |
| MEMS | ...0007 | notify | 100 bytes | Decoded (8×12 byte samples) |
| Unknown | ...0008 | notify | — | Silent (always) |

### Settings Packet (14 bytes)
```
08 01 03 01 03 01 03 01 03 01 01 01 01 XX
```
- Last byte (XX) controls mode:
  - 0x01 = base EEG + MEMS
  - 0x05 = high-rate MEMS
  - 0x07 = different data format (not PPG activation)

### MEMS Sample Format (12 bytes)
```
[0-1]  accelerometer X (int16, little-endian, scale ~8192 LSB/g)
[2-3]  accelerometer Y
[4-5]  accelerometer Z
[6-7]  gyroscope X (int16, little-endian)
[8-9]  gyroscope Y
[10-11] gyroscope Z
```

### Tools Created
- `sdk_ctypes_v3.py` — ✅ Working SDK test with callbacks (LED ON)
- `sdk_ctypes_no_cardio.py` — SDK without Cardio (LED OFF)
- `sdk_ctypes_cardio_only.py` — SDK Cardio only (LED ON)
- `sdk_ctypes_connect_only.py` — SDK connect only (LED OFF)
- `sdk_cardio_no_start.py` — SDK Cardio without start (LED OFF)
- `sdk_cardio_after_start.py` — SDK Cardio created after start (LED OFF)
- `sdk_ppg_raw_capture.py` — SDK PPG data capture
- `sdk_mode_tracking.py` — SDK mode change tracking
- `sdk_led_step_by_step.py` — Interactive step-by-step (requires manual input)
- `cli-connect-only.ts` — CLI connect only
- `cli-cardio-mimic.ts` — CLI command variations
- `cli-full-subscribe.ts` — CLI subscribe all characteristics
