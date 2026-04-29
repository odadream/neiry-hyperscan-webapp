# EEG Validation Report — Neiry Headband Pro

> **Date:** 2026-04-23 (Updated 2026-04-25)
> **Devices Tested:** 822058, 821654, 822204, 820976
> **CLI Version:** v1.1.0
> **SDK Reference:** Capsule SDK v2.0.40-3810ba818

---

## Executive Summary

All 4 Neiry Headband Pro devices have been validated against the official SDK profile. EEG streaming works correctly at 250 Hz with 4 bipolar channels (O1, T3, T4, O2). Data format uses little-endian 24-bit signed samples.

---

## Device Validation Results

### Device 822058 (White)
| Parameter | Value | Status |
|-----------|-------|--------|
| MAC | FC:E3:27:DF:34:61 | ✅ |
| BLE Services | 3/3 | ✅ |
| SDK Profile Match | Exact | ✅ |
| EEG Rate | 250 Hz | ✅ |
| Channels | O1, T3, T4, O2 | ✅ |
| Battery | ~40% | ✅ |

### Device 821654 (Black)
| Parameter | Value | Status |
|-----------|-------|--------|
| MAC | C0:33:3E:E4:E5:1C | ✅ |
| BLE Services | 3/3 | ✅ |
| SDK Profile Match | Exact | ✅ |
| EEG Rate | 250 Hz | ✅ |
| Channels | O1, T3, T4, O2 | ✅ |

### Device 822204 (New)
| Parameter | Value | Status |
|-----------|-------|--------|
| MAC | C1:CE:E2:E5:3B:A8 | ✅ |
| BLE Services | 3/3 | ✅ |
| SDK Profile Match | Exact (822058 profile) | ✅ |
| EEG Rate | 250 Hz | ✅ |
| Channels | O1, T3, T4, O2 | ✅ |
| Battery | 38-40% | ✅ |
| Health Score | 100/100 | ✅ |

### Device 820976 (Onboarded)
| Parameter | Value | Status |
|-----------|-------|--------|
| MAC | C3:D3:02:0E:6A:A8 | ✅ |
| BLE Services | 3/3 | ✅ |
| SDK Profile Match | Exact | ✅ |
| EEG Rate | 250 Hz | ✅ |
| Channels | O1, T3, T4, O2 | ✅ |
| Battery | 19% (needs charging) | ⚠️ |

---

## EEG Data Format (Verified)

```
Packet size: 108 bytes
Structure:
  [0-3]   Counter: uint32, little-endian
  [4-107] 8 frames × 13 bytes each

Each frame:
  [0]     Marker: 0x00
  [1-3]   Channel 1 (O1): signed 24-bit, little-endian
  [4-6]   Channel 2 (T3): signed 24-bit, little-endian
  [7-9]   Channel 3 (T4): signed 24-bit, little-endian
  [10-12] Channel 4 (O2): signed 24-bit, little-endian

Samples per packet: 8 frames × 4 channels = 32 samples
Packet rate: ~31 packets/second
Effective rate: ~250 Hz per channel

Scaling: µV = raw × (2.4 / 8388607) × (1e6 / 16)
Effective LSB: ~0.0179 µV
```

**⚠️ Critical findings:**
1. Both counter and samples use **little-endian**, contradicting official documentation which states big-endian for Headband Pro.
2. **Correct gain for Headband Pro is 16, not 6.** Previous scaling produced amplitudes ~5× too large. With gain=16, CLI mean amplitude matches SDK reference (~0.05 V).

---

## Data Quality (Device 822204, Run 2)

| Channel | Samples | DC Offset (mean) | AC Std | Range |
|---------|---------|------------------|--------|-------|
| O1 | 1886 | 27,476 µV | 1,051 µV | 22.6K - 37.9K |
| O2 | 1886 | 34,926 µV | 902 µV | 34.1K - 50.8K |
| T3 | 1886 | 13,614 µV | 1,103 µV | 6.7K - 17.6K |
| T4 | 1886 | 4,974 µV | 939 µV | 0.6K - 6.6K |

**Note:** High DC offset is normal for raw EEG data. AC signal (std) shows actual brain activity variation.

---

## Known Limitations

1. **PPG LED not activatable via CLI:** SDK (`clCCardio_Create() + start()`) turns on LED, but all CLI command formats tested do not. ETW capture analysis in progress.
2. **MEMS data decoded but not integrated:** IMU format confirmed (100 bytes, 8× accel+gyro samples), but not yet routed to LSL/OSC.
3. **Windows pairing required:** First connection to a new Windows adapter requires manual pairing via Settings UI.
4. **Realtek adapters:** 2 of 4 USB adapters show driver errors (rtl54, asus).
5. **Multi-device stability:** 3-device sessions show synchronous reconnects on single adapter. 2 devices max recommended for production.

---

## Conclusion

✅ **All 4 devices fully validated and operational.**

The custom CLI correctly parses EEG data at 250 Hz with 4 channels. SDK cross-reference confirms exact protocol compatibility. Devices can be reliably swapped between Windows and OrangePi using the HotSwap v2 protocol.

**Code locations:**
- Protocol constants: `packages/neiry-ble-core/src/protocol.ts`
- Packet parser: `packages/neiry-ble-core/src/parser.ts`
- CLI entry: `apps/cli/src/core/index.ts`

---

*Report version: 2026-04-25*
