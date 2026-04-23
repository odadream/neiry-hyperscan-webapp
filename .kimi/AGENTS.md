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

### Rule 2a: BT Adapter Change Requires Re-Pairing
**CRITICAL:** When the BT USB dongle is changed (e.g., moved from OrangePi to PC, or swapped for a different dongle), Windows treats the device as paired with the OLD adapter.

**Symptom:** SDK scan finds 0 devices even though the Headband is ON and nearby.

**Solution:**
1. Remove the Headband from Windows Bluetooth paired devices (Settings → Bluetooth & devices → Remove "Headband")
2. Long-press the Headband button until LED blinks rapidly (pairing mode)
3. Pair the Headband with Windows again via Settings → Add device → Bluetooth
4. Only then run SDK test

**Why:** Windows stores pairing keys (LTK) per adapter. The old adapter's keys don't work with the new one.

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

### Rule 6: EEG Data Endianness (CRITICAL)
**Device 822058 sends EEG data in LITTLE-ENDIAN format.**

This contradicts the official documentation which states big-endian for Headband Pro.

**Affected fields:**
- 4-byte packet counter: `data.getUint32(0, true)` (little-endian)
- 24-bit channel samples: bytes `[low, mid, high]` (little-endian)

**Previous incorrect code:**
```typescript
rawCounter = data.getUint32(0, false); // WRONG: big-endian
raw = (data.getUint8(offset) << 16) | ...; // WRONG: big-endian
```

**Correct code:**
```typescript
rawCounter = data.getUint32(0, true); // CORRECT: little-endian
raw = data.getUint8(offset) | (data.getUint8(offset + 1) << 8) | ...; // CORRECT
```

### Rule 7: Notify Listener Setup Order (CRITICAL)
**Always call `addEventListener('characteristicvaluechanged', handler)` BEFORE `startNotifications()`.**

If `startNotifications()` is called before the listener is attached, the first notifications may be lost.

**Correct order:**
```typescript
char.addEventListener('characteristicvaluechanged', handler);
await char.startNotifications();
```

**Incorrect order:**
```typescript
await char.startNotifications(); // DON'T DO THIS
char.addEventListener('characteristicvaluechanged', handler);
```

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

---

## BLE Capture Progress (2026-04-22)

### ✅ ETW BTHPORT Capture WORKS (no admin needed!)

**Breakthrough:** `netsh trace start provider=Microsoft-Windows-BTH-BTHPORT capture=yes` works WITHOUT admin privileges and captures real HCI packets!

**Capture files:**
- `logs/ble-captures/bthport_20260422_0142.csv` — SDK with Cardio (LED ON)
- `logs/ble-captures/bthport_with_cardio.csv` — SDK with Cardio (ETL export)
- `netsh_bth_20260422_0139.etl` — First successful BTHUSB capture (6.3 MB)

**What the capture contains:**
- BLE advertisement packets (`0x3E...` HCI events)
- Headband MAC visible: `1C:E5:E4:3E:33:C0` (little-endian of `c0:33:3e:e4:e5:1c`)
- HCI commands/responses: `0x0E04020B2000`, `0x0C20020100`
- Device name in advertisement: `Headband`

### ⚠️ NEW FINDING: LED turns ON even WITHOUT Cardio!

**Test result (2026-04-22 01:44):**
- `sdk_ctypes_no_cardio.py` (NO Cardio object) → RED=42, LED ON
- This contradicts earlier findings where LED required Cardio

**Hypothesis:** Device "remembers" PPG state from previous connection, OR the `start()` command itself now triggers LED (firmware update?)

### 🔧 Tools Created for Capture

| Tool | Purpose | Status |
|------|---------|--------|
| `opi-sniffer/opi-setup.ts` | Verify OrangePi readiness | ✅ Works |
| `opi-sniffer/opi-capture-start.ts` | Start btmon on OrangePi | ✅ Works |
| `opi-sniffer/opi-capture-stop.ts` | Stop btmon, retrieve files | ✅ Works |
| `opi-sniffer/opi-decode.ts` | Decode .snoop to text | ✅ Works |
| `opi-sniffer/sdk-runner.ts` | Run SDK ctypes test on PC | ✅ Works |
| `opi-sniffer/capture-orchestrator.ts` | Main orchestrator | ⚠️ Needs fix |
| `opi-sniffer/run-etw-capture.ps1` | ETW capture (admin) | ⚠️ Needs admin |
| `netsh trace` (manual) | ETW BTHPORT capture | ✅ Works without admin! |

### 📋 NEXT STEPS (for tomorrow)

1. **Compare two captures:**
   - `bthport_with_cardio.csv` vs baseline (no Cardio or no start)
   - Look for extra ATT Write Commands after connection
   - Focus on packets around `start()` time

2. **Run baseline capture:**
   - SDK connect-only (no start) → LED should be OFF
   - SDK with start but NO Cardio → check if LED is ON
   - Compare HCI command sequences

3. **Decode HCI packets:**
   - Parse `0x3E...` advertisement events
   - Parse `0x02...` HCI commands
   - Look for ATT Write to characteristic 0x0003 (commands)

4. **OrangePi sniffer still useful:**
   - For passive RF capture (independent of host)
   - btmon on hci0 captures all BLE traffic in range
   - Can capture CLI + SDK traffic simultaneously

## Protocol Decoded So Far

### Service: 7e400001-b534-f393-68a9-e50e24dcca95
| Char | UUID | Properties | Data | Status |
|------|------|-----------|------|--------|
| Battery/Status | ...0002 | read, notify | 4 bytes (status) | Decoded |
| Commands | ...0003 | write | 1 byte | Confirmed |
| **EEG Data** | **...0004** | **notify** | **108 bytes** | **✅ Fully decoded** |
| MEMS | ...0005 | notify | 100 bytes | Decoded (8×12 byte samples) |
| Unknown | ...0007 | notify | — | Not tested |
| Unknown | ...0008 | notify | — | Silent (always) |

### EEG Packet Format (108 bytes, 8 frames)
```
[0-3]    Counter (uint32, LITTLE-ENDIAN) >> 3
[4]      Marker 0x00
[5-7]    O1 (int24, LITTLE-ENDIAN)
[8-10]   T3 (int24, LITTLE-ENDIAN)
[11-13]  T4 (int24, LITTLE-ENDIAN)
[14-16]  O2 (int24, LITTLE-ENDIAN)
[17-29]  Frame 2 (same structure)
...      Frames 3-7
[97-107] Frame 8 (same structure)
```
- **Frames per packet:** 8
- **Samples per packet:** 32 (8 frames × 4 channels)
- **Sample rate:** 250 Hz
- **Packets per second:** ~30
- **Scaling:** µV = signed24 × (2.4 / 8388607) × (1e6 / 6)
- **Endianness:** LITTLE-ENDIAN (both counter and samples)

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

## BLE HCI Capture Analysis (2026-04-22)

### Capture Method
ETW BTHPORT provider via 
etsh trace (NO admin required):
`ash
netsh trace start provider=Microsoft-Windows-BTH-BTHPORT capture=yes report=no maxsize=256 tracefile="capture.etl"
# Run SDK test
netsh trace stop
tracerpt capture.etl -o capture.csv -of CSV -y
`

### Key Finding: ATT Write Command ONLY with Cardio

| Command | Handle | Value | With Cardio | Without Cardio | Description |
|---------|--------|-------|:-----------:|:--------------:|-------------|
|  x0B20 | 0x004C | 3C000001 | ? 3x | ? | **PPG/Cardio activation?** |
|  x0B20 | 0x01BD | 1D000000 | ? | ? | Common command |
|  x0B20 | 0x01BD | 1D000001 | ? | ? | Common command |
|  x0C20 | 0x0002 |  0 | ? | ? | Battery notify disable? |
|  x0C20 | 0x0002 |  1 | ? | ? | Battery notify enable? |

### Hypothesis
Handle  x004C with value  x3C000001 is the **PPG LED activation command**.
It is sent by SDK when clCCardio_Create() is called, BEFORE start().

### Next Step
Try sending this ATT Write Command via CLI/webbluetooth to activate PPG.
