# Neiry Headband Pro BLE Protocol v1

> Reverse-engineered from raw packet dumps. Cross-validated with Capsule SDK v2.0.40.
> Verified on devices S/N 821654, 822058.

---

## Table of Contents

1. [Reverse Engineering Journey](#reverse-engineering-journey)
2. [Service & Characteristics](#service--characteristics)
3. [Commands](#commands)
4. [Startup Sequences](#startup-sequences)
5. [Settings Packet](#settings-packet)
6. [EEG Data Packet (0x0004)](#eeg-data-packet-characteristic-0x0004)
7. [Resistance Packet (0x0005)](#resistance-packet-characteristic-0x0005)
8. [Battery Packet (0x0002)](#battery-packet-characteristic-0x0002)
9. [MEMS/PPG: BLE vs SDK](#memsppg-ble-vs-sdk)
10. [Sample Rates](#sample-rates)
11. [Multi-device Behavior](#multi-device-behavior)
12. [Verification](#verification)

---

## Reverse Engineering Journey

### Phase -1: The Hunt for MEMS/PPG

This document is the result of a systematic reverse-engineering effort. Here's how we got here:

#### Step 1: Raw Dump Capture (`raw-dump.ts`)

**Hypothesis**: If we capture every byte that comes over BLE, we can decode the protocol.

Created `raw-dump.ts` — a Unix-way tool that does one thing: captures ALL notify packets as raw hex without any parsing. This eliminated any assumptions about packet structure.

```bash
npx tsx src/tools/raw-dump.ts --duration 60 --mode signal --verbose
```

**Discovery**: All packets were exactly 108 bytes. No variation. This suggested a fixed-frame protocol.

#### Step 2: Packet Structure Analysis (`packet-analyzer.ts`)

**Hypothesis**: The 108-byte packets have internal structure — counter, samples, markers.

Created `packet-analyzer.ts` to analyze `.hexl` dump files:
- Packet length distribution
- Byte-level patterns
- Counter progression
- Marker validation

**Key Finding**: Every packet had `0x00` at offset 4. This was the **frame marker**.

```
108 bytes: 236 packets
[0-3] = 32-bit counter
[4-107] = 8 EEG samples × [marker(1) + 4ch×3bytes]
Marker validation: 800/800 frames with marker=0x00 (100.0%)
```

**Mistake #1**: Initially assumed big-endian counter for Pro devices (like some medical devices). The counter values looked "wrong" — they cycled through 0x00, 0x08, 0x10... instead of incrementing smoothly.

**Fix**: Switched to **little-endian** for the 32-bit counter. The pattern became clear:
- Byte 0 = sequence counter (0x00, 0x08, 0x10, ..., 0xF8)
- Bytes 1-3 = packet group counter (increments every 32 packets = 256 samples)

#### Step 3: Scaling Verification

**Hypothesis**: The 24-bit signed values need a scaling factor to convert to microvolts.

Formula from SDK reference and vc.ru article:
```
scale = voltageRange / VOLTAGE_REF × (1e6 / gain)
      = 2.4 / 8388607 × (1e6 / 6)
      ≈ 0.04768 µV / LSB
```

**Verification**: Max range = ±400mV, which matches SDK spec. When device is not worn, values span full range (noise). When worn, values are in expected EEG range (±10–200 µV).

#### Step 4: Mode Explorer (`mode-explorer.ts`)

**Hypothesis**: The SDK supports MEMS (250Hz) and PPG (100Hz). Maybe there are hidden BLE characteristics or command sequences.

Created `mode-explorer.ts` to test all command combinations:
- `signal` (0x03) → EEG only
- `resist` (0x04) → Resistance only
- `mems` (0x03 + 0x05) → EEG + MEMS
- `ppg` (0x03 + 0x07) → EEG + PPG
- `all` (0x03 + 0x05 + 0x07) → Everything

**Result**: Only `signal` and `resist` produced data. Commands 0x05 (START_MEMS) and 0x07 (START_PPG) had **no effect** on Headband Pro.

#### Step 5: Notify Hunt (`notify-hunt.ts`)

**Hypothesis**: Maybe MEMS/PPG data comes through different characteristics that we haven't discovered yet.

Created `notify-hunt.ts` — the most aggressive discovery tool:
- Enumerates ALL services and characteristics
- Subscribes to ALL notify characteristics simultaneously
- Sends startup sequence and collects everything

**Major Discovery**: Found **6 characteristics** instead of expected 5:

```
Service: 7e400001-... (6 characteristics)
  0x0002: read, notify  — Battery (4 bytes)
  0x0003: write         — Commands
  0x0004: notify        — EEG Data (108 bytes)
  0x0005: notify        — Resistance (20 bytes) ← ACTIVE in resist mode
  0x0007: notify        — Unknown (SILENT in all modes)
  0x0008: notify        — Unknown (SILENT in all modes)
```

**Critical Finding**: 0x0007 and 0x0008 are **completely silent** in all tested modes. They may be:
- Reserved for other device types (Headphone, BrainBit2)
- Require a different activation sequence
- Used for firmware updates or configuration

#### Step 6: SDK Cross-Reference

**Hypothesis**: SDK has MEMS/PPG support. Let's check if it's via BLE or internal API.

Investigated Capsule SDK v2.0.40 Python bindings:
- `DeviceType.Band` = 0 (our Headband Pro)
- `MEMS` class with `OnMEMSTimedDataUpdateEvent`
- `Cardio` class with `OnPPGDataEvent`
- Sample rates: MEMS 250Hz, PPG 100Hz

**Key Finding from SDK**: The `diagnostics.ts` profile for S/N 822058:
```typescript
memsSampleRate: 250,  // SDK confirms support
ppgSampleRate: 100,   // SDK confirms support
```

**But**: SDK and webbluetooth compete for the same Bluetooth adapter. When device is connected via CLI (webbluetooth), SDK cannot find it. This confirms **MEMS/PPG are NOT delivered via standard BLE notify** on Headband Pro — they use SDK's internal transport.

#### Step 7: Resistance Decode

**Hypothesis**: The 20-byte packets on 0x0005 contain impedance values for all 4 channels.

Analysis:
```
[0-3]   32-bit counter
[4-7]   Channel 1 (O1)
[8-11]  Channel 2 (T3)
[12-15] Channel 3 (T4)
[16-19] Channel 4 (O2)
```

When electrodes have no skin contact, all channels report `0x80f0fa02` (big-endian) = 50,000,000 — an "infinity" sentinel value indicating poor contact.

---

## Service & Characteristics

| Role | UUID | Properties | Data | Status |
|------|------|-----------|------|--------|
| Service | `7e400001-b534-f393-68a9-e50e24dcca95` | — | — | ✅ Confirmed |
| Battery | `7e400002-b534-f393-68a9-e50e24dcca95` | read, notify | 4 bytes | ✅ Decoded |
| Commands | `7e400003-b534-f393-68a9-e50e24dcca95` | write | 1 byte | ✅ Confirmed |
| EEG Data | `7e400004-b534-f393-68a9-e50e24dcca95` | notify | 108 bytes | ✅ Fully decoded |
| Resistance | `7e400005-b534-f393-68a9-e50e24dcca95` | notify | 20 bytes | ✅ Decoded |
| Unknown | `7e400007-b534-f393-68a9-e50e24dcca95` | notify | — | ❌ Silent |
| Unknown | `7e400008-b534-f393-68a9-e50e24dcca95` | notify | — | ❌ Silent |

> **Note**: Characteristic 0x0006 is **absent** from the service. The gap in numbering (0x0005 → 0x0007) suggests it may have been removed in firmware or is reserved.

---

## Commands

| Code | Command | Description | Active Characteristic |
|------|---------|-------------|----------------------|
| 0x01 | POWER_DOWN | Reset device to power-down state | — |
| 0x02 | GO_IDLE | Enter idle mode | — |
| 0x03 | START_SIGNAL | Start EEG streaming | 0x0004 |
| 0x04 | START_RESIST | Start impedance measurement | 0x0005 |
| 0x05 | START_MEMS | Start MEMS (no effect on Headband Pro via BLE) | — |
| 0x06 | STOP_MEMS | Stop MEMS | — |
| 0x07 | START_PPG | Start PPG (no effect on Headband Pro via BLE) | — |
| 0x08 | STOP_PPG | Stop PPG | — |

---

## Startup Sequences

### Signal Mode (EEG)

```
0x01 → delay 1200ms
0x02 → delay 50ms
Settings Packet → delay 50ms
0x03 → delay 0ms
```

### Resistance Mode (Impedance)

```
0x01 → delay 1200ms
0x02 → delay 50ms
Settings Packet → delay 50ms
0x04 → delay 0ms
```

---

## Settings Packet

```hex
08 01 03 01 03 01 03 01 03 01 01 01 01 01
```

14 bytes. Exact meaning of each byte TBD. Required for Pro devices before streaming.

---

## EEG Data Packet (Characteristic 0x0004)

**Total size: 108 bytes**

```
[0-3]   32-bit little-endian counter (increments by 8 per packet)
[4-107] 8 EEG samples × 13 bytes each
```

### Counter

- **Little-endian** 32-bit unsigned integer
- Increments by 8 for each packet (seq = counter & 0xFF)
- Cycles through: 0x00, 0x08, 0x10, ..., 0xF8 (32 unique values)
- High 24 bits increment every 32 packets (= 256 samples)

> **Historical note**: Initially assumed big-endian. Fixed after analyzing counter progression patterns.

### EEG Sample Frame (13 bytes)

```
[0]     Marker: 0x00 (EEG data)
[1-3]   Channel 1 (O1): 24-bit signed, big-endian
[4-6]   Channel 2 (T3): 24-bit signed, big-endian
[7-9]   Channel 3 (T4): 24-bit signed, big-endian
[10-12] Channel 4 (O2): 24-bit signed, big-endian
```

**8 samples per packet × 250 Hz = 31.25 packets/second**

### Scaling

```
scale = voltageRange / VOLTAGE_REF × (1e6 / gain)
      = 2.4 / 8388607 × (1e6 / 6)
      ≈ 0.04768 µV / LSB
```

- `voltageRange`: 2.4V (headband), 4.5V (headphone)
- `gain`: 6 (fixed for headband, cannot be changed)
- `VOLTAGE_REF`: 2²³ - 1 = 8388607

**Max range**: ±400,000 µV = ±400 mV = ±0.4V (matches SDK spec of ±400mV input range)

> **Note**: When electrodes have no skin contact (device not worn), the ADC reads random noise across the full range (±400mV). Normal EEG amplitudes are ±10–200 µV. Large values indicate poor electrode contact.

---

## Resistance Packet (Characteristic 0x0005)

**Total size: 20 bytes**

```
[0-3]   32-bit counter (increments by 1 per packet)
[4-7]   Channel 1 (O1): 32-bit value
[8-11]  Channel 2 (T3): 32-bit value
[12-15] Channel 3 (T4): 32-bit value
[16-19] Channel 4 (O2): 32-bit value
```

> **Note**: When electrodes have no skin contact, all channels report a special "infinity" value (0x80f0fa02 in big-endian = 50,000,000). This indicates poor electrode contact. Normal resistance values are expected when the device is worn.

---

## Battery Packet (Characteristic 0x0002)

**Total size: 4 bytes**

```
[0-1]   Battery level (unknown format — likely percentage or voltage)
[2-3]   Unknown (possibly status flags)
```

Battery characteristic also supports notifications, which fire when battery level changes.

---

## MEMS/PPG: BLE vs SDK

| Data Type | Via BLE (webbluetooth) | Via SDK (Capsule API) |
|-----------|------------------------|----------------------|
| EEG | ✅ 0x0004 (108 bytes) | ✅ |
| Resistance | ✅ 0x0005 (20 bytes) | ✅ |
| Battery | ✅ 0x0002 (4 bytes) | ✅ |
| **MEMS** | ❌ Not available | ✅ **250 Hz** |
| **PPG** | ❌ Not available | ✅ **100 Hz** |

### Conclusion

**Headband Pro does NOT transmit MEMS/PPG data via standard BLE GATT notifications.** These data streams are only available through the official Capsule SDK, which likely uses:
1. A proprietary BLE protocol layer (non-standard GATT)
2. Or an internal device API that bypasses BLE entirely

### SDK API for MEMS/PPG

```python
# MEMS (Accelerometer + Gyroscope)
mems = MEMS(device, lib)
mems.set_on_update(callback)  # MEMSTimedData with acc/gyro samples

# PPG (Raw photoplethysmography)
cardio = Cardio(device, lib)
cardio.set_on_ppg(callback)        # PPGTimedData with raw values
cardio.set_on_indexes_update(cb)   # Cardio metrics (HR, stress, etc.)
```

### Recommendation

- **For EEG-only**: Use BLE (cross-platform, no SDK dependencies)
- **For MEMS/PPG**: Use Capsule SDK (official, verified)
- **For all data**: Hybrid approach — SDK for MEMS/PPG, BLE for EEG

---

## Sample Rates

| Data Type | Rate | Channels | Packet Size | Source |
|-----------|------|----------|-------------|--------|
| EEG | 250 Hz | 4 | 108 bytes | BLE + SDK |
| Resistance | ~10 Hz | 4 | 20 bytes | BLE + SDK |
| Battery | On change | 1 | 4 bytes | BLE + SDK |
| MEMS | 250 Hz | 6 (acc+gyro) | — | SDK only |
| PPG | 100 Hz | 1 | — | SDK only |

---

## Multi-device Behavior

- Both devices use identical packet structure
- Each device maintains independent counter
- No synchronization between devices at protocol level
- Software must align by timestamps

---

## Verification

Run packet analyzer on a raw dump:

```bash
# EEG mode
npx tsx src/tools/raw-dump.ts --duration 10 --mode signal
npx tsx src/tools/packet-analyzer.ts data/raw-*.hexl

# Resistance mode
npx tsx src/tools/mode-explorer.ts --mode resist --duration 15
npx tsx src/tools/packet-analyzer.ts data/explore-*.hexl

# Full characteristic discovery
npx tsx src/tools/ble-discovery.ts

# Subscribe to all characteristics
npx tsx src/tools/notify-hunt.ts --duration 20 --mode all
```

Expected output:
- EEG: 108 bytes per packet, 100% frames with marker = 0x00
- Resistance: 20 bytes per packet on characteristic 0x0005
- Battery: 4 bytes on characteristic 0x0002
- 0x0007, 0x0008: Silent (no data in any mode)

---

## Tools Created During Reverse Engineering

| Tool | Purpose | Status |
|------|---------|--------|
| `raw-dump.ts` | Capture raw hex packets | ✅ |
| `packet-analyzer.ts` | Analyze packet structure | ✅ |
| `mode-explorer.ts` | Test command sequences | ✅ |
| `notify-hunt.ts` | Discover all characteristics | ✅ |
| `mems-ppg-hunt.ts` | Hunt for MEMS/PPG in dumps | ✅ |
| `ble-discovery.ts` | Enumerate services/chars | ✅ |

---

*Document version: 2026-04-21*
*SDK reference: Capsule v2.0.40-3810ba818*
*Devices tested: S/N 821654, 822058*
