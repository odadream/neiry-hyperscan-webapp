# Neiry Device Diagnostics Report

**Date:** 2026-04-21 (Updated 2026-04-25)
**SDK Version:** Capsule v2.0.40-3810ba818
**CLI Version:** v1.1.0 (restructure/monorepo)
**Platform:** Windows 10/11, Node.js v22.17.0

---

## Executive Summary

This report documents the validation of Neiry Headband devices using both the **official Capsule SDK** and our **custom BLE implementation** (`webbluetooth`/`SimpleBLE`). The goal is to identify device health issues before relying on them for EEG data collection.

| Device | BLE MAC | SDK Status | BLE Status | Verdict |
|--------|---------|-----------|------------|---------|
| Headband S/N 822058 | `fc:e3:27:df:34:61` | ✅ PASS | ✅ PASS | Healthy |
| Headband S/N 821654 | `c0:33:3e:e4:e5:1c` | ✅ PASS | ✅ PASS | Healthy |
| Headband S/N 822204 | `c1:ce:e2:e5:3b:a8` | ✅ PASS | ✅ PASS | Healthy |
| Headband S/N 820976 | `c3:d3:02:0e:6a:a8` | ✅ PASS | ✅ PASS | Healthy, onboarded |

---

## SDK Validation Results

### Device Profile (from SDK diagnostics)

```
Name:        Headband
Serial:      822058
Type:        Band (0)
EEG Rate:    250 Hz
MEMS Rate:   250 Hz
PPG Rate:    100 Hz
Channels:    O1-T3, O2-T4 (bipolar)
Battery:     65% → 64%
PPG IR/Red:  0 / 42
Mode:        SignalAndResist
Connection:  2215ms
Stream:      1175 samples / 5 sec ✅
```

### Key Findings

1. **Firmware supports Signal+Resist simultaneously** — mode `SignalAndResist` (value 2) confirmed
2. **No Device Information Service** — firmware version unavailable via BLE GATT (expected)
3. **SDK .NET Assembly:** `CapsuleClient.dll` is .NET, not native. `ctypes` does not work — use `pythonnet` or GUI.

---

## BLE Implementation Findings

### Issue #1: Second Device Shows 0 Services After Connect

**Symptom:** `getPrimaryServices()` returns `[]` for some devices

**Root Cause:** Device paired to different adapter / cross-platform bonding conflict.

**Resolution:**
1. ✅ Remove old bonding from Windows Bluetooth settings
2. ✅ Put device in pairing mode (long-press 5s, fast green blink)
3. ✅ Re-pair via Settings → Bluetooth → Add device
4. ✅ Use `hotswap.py` for automated cross-platform switching

### Issue #2: First Device Hangs After Disconnect

**Symptom:** After `disconnect()`, subsequent `connect()` fails with timeout

**Root Cause:** Device enters intermediate state where GATT remains cached but unusable

**Workaround:**
```typescript
// Add delay after disconnect
await manager.disconnect(deviceId);
await sleep(3000); // Allow BLE stack to clean up
```

### Issue #3: Endianness Mismatch

**Symptom:** EEG data appears garbled / incorrect amplitude

**Root Cause:** Official documentation states big-endian; actual device sends little-endian

**Fix:** Parser updated to use little-endian for both counter and samples

```typescript
// CORRECT (little-endian)
rawCounter = data.getUint32(0, true);
raw = data.getUint8(offset) | (data.getUint8(offset + 1) << 8) | (data.getUint8(offset + 2) << 16);

// INCORRECT (big-endian — old code)
// rawCounter = data.getUint32(0, false);
// raw = (data.getUint8(offset) << 16) | ...;
```

---

## Cross-Reference: SDK vs BLE

| Capability | SDK (CapsuleClient.dll) | BLE (webbluetooth) | Notes |
|-----------|------------------------|-------------------|-------|
| Discovery | ✅ Native BLE scan | ✅ `requestDevice` with `deviceFound` | SDK finds by type filter |
| Connection | ✅ Proprietary | ✅ GATT connect + retry | SDK handles retries internally |
| Firmware version | ✅ Via SDK API | ❌ No DIS service | Must use SDK for version |
| EEG streaming | ✅ 250Hz, 4ch | ✅ Same (reverse-engineered) | Protocol matches |
| MEMS streaming | ✅ 250Hz | ✅ Decoded | `packages/neiry-ble-core/src/parser.ts` |
| PPG streaming | ✅ 100Hz | ⚠️ Data format unknown | LED activation requires SDK |
| Resistances | ✅ Simultaneous | ✅ Supported in protocol | Mode `SignalAndResist` |
| Battery | ✅ Real-time | ✅ Via characteristic 0x0018 | Same |
| Signal quality | ✅ SDK artifacts | ❌ Not available | SDK proprietary algorithm |
| Calibrations | ✅ Closed-eyes, baselines | ❌ Not available | SDK proprietary |
| LED activation | ✅ `clCCardio_Create()` | ❌ Not reproducible | Phase 5 investigation |

---

## Recommendations

### For Production Use

1. **Always validate devices with `--diagnose` before sessions**
   ```bash
   cd apps/cli
   npx tsx src/core/index.ts --diagnose
   ```

2. **Use `--diagnose-device` for detailed health check**
   ```bash
   npx tsx src/core/index.ts --diagnose-device
   ```

3. **Isolate problematic devices with `--test-single`**
   ```bash
   npx tsx src/core/index.ts --test-single
   ```

4. **Power-cycle devices between sessions** if intermittent failures occur

5. **Clear Windows BLE cache** if device consistently shows 0 services:
   - Settings → Bluetooth → Remove device
   - Or use hotswap: `python apps/cli/src/tools/hotswap/hotswap.py switch ...`

6. **Charge devices to 50%+** before sessions (822204 failed at 4% battery)

### For Development

1. **MEMS streaming** — format decoded, integrate into LSL/OSC pipeline
2. **PPG LED activation** — Phase 5 ETW capture analysis in progress
3. **Connection state machine** — track `PowerDown → Idle → Signal` transitions
4. **Implement powerdown command** (0x01) before connect to reset stuck devices
5. **Add BLE cache invalidation** on Windows via adapter reset

---

## Appendix: Known Device Profiles

### Headband S/N 822058

```typescript
{
  serial: '822058',
  name: 'Headband',
  type: 'Band',
  typeCode: 0,
  eegSampleRate: 250,
  memsSampleRate: 250,
  ppgSampleRate: 100,
  channelsBipolar: ['O1-T3', 'O2-T4'],
  supportsSignalAndResist: true,
  validatedAt: '2026-04-21T15:28:43+03:00',
  sdkVersion: 'v2.0.40-3810ba818',
}
```

### Neiry BLE UUIDs (Confirmed)

| Service/Characteristic | UUID | Handle | Properties |
|------------------------|------|--------|------------|
| Neiry Service | `7e400001-b534-f393-68a9-e50e24dcca95` | — | Primary |
| Battery/Status | `7e400002-b534-f393-68a9-e50e24dcca95` | 0x0018 | read, notify |
| Commands (TX) | `7e400003-b534-f393-68a9-e50e24dcca95` | 0x001D | write |
| EEG Data (RX) | `7e400004-b534-f393-68a9-e50e24dcca95` | 0x001F | notify |
| MEMS Data | `7e400005-b534-f393-68a9-e50e24dcca95` | 0x0023 | notify |
| Unknown | `7e400007-b534-f393-68a9-e50e24dcca95` | 0x0027 | notify |
| Unknown | `7e400008-b534-f393-68a9-e50e24dcca95` | 0x002B | notify |
| Nordic DFU | `8ec90003-b5a3-f393-e0a9-e50e24dcca9e` | 0x0030 | write, indicate |

> **Note:** Device Information Service is **absent** on Neiry devices. Do not rely on it for firmware version.

---

## Files Generated

- `apps/cli/src/tools/diagnostic/verify_822204.ts` — Device verification script
- `apps/cli/src/core/diagnostics.ts` — TypeScript diagnostics module
- `docs/DEVICE_DIAGNOSTICS_REPORT.md` — This report
- `var/logs/` — JSONL structured logs + markdown reports

---

*Report version: 2026-04-25*
*Protocol package: packages/neiry-ble-core/src/*
