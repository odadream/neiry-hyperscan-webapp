# ESP32-SDK-CLI Three-Way Baseline Validation

> **Historical baseline:** branch/commit fixed at measurement time. For current measurements and open issues see [`esp32-multi-device-pipeline.md`](esp32-multi-device-pipeline.md).

**Date:** 2026-04-29  
**Branch:** `feat/esp32-bridge-live-stream`  
**Baseline Tag:** `v0.6.0`  
**Headband:** Neiry Headband Pro S/N 821654, MAC `c0:33:3e:e4:e5:1c`  
**Test Conditions:** On-head, equal environmental conditions (same room, same time window)

---

## Summary

| Pipeline | Correlation vs SDK | Sample Rate | Packet Loss | Max Gap | Notes |
|----------|-------------------|-------------|-------------|---------|-------|
| **SDK** (Capsule DLL v2.0.40) | — | 250.0 Hz | 0% | ~4 ms | Reference |
| **CLI** (Windows BLE + neiry-ble-core) | r = 0.9938 | 250.6 Hz | 0% | 382 ms | Windows BLE jitter |
| **ESP32** (ESP32-C5 NimBLE bridge → LSL) | r = 0.9835 | 250.2 Hz | 0% | 154 ms | Serial/JSONL overhead |

**CLI ↔ ESP32 cross-correlation:** r = 0.9636

---

## 1. SDK Recording (Reference)

- **Tool:** `apps/cli/src/tools/validation/sdk-eeg-recorder.py`
- **Duration:** 30 s
- **Samples:** ~7500
- **Rate:** 250.0 Hz (nominal)
- **Output format:** Wide CSV (`timestamp_ms, O1, T3, T4, O2`) in Volts
- **Scaling:** ~0.14 V peak-to-peak
- **Gaps:** Minimal (~4 ms max, USB CDC/driver scheduling)

---

## 2. CLI Recording (Windows BLE)

- **Tool:** `npx tsx apps/cli/src/core/index.ts --auto --max-devices 1 --duration 30`
- **Duration:** 30 s
- **Samples:** 7640
- **Rate:** 250.6 Hz
- **Output format:** Long CSV → converted to wide
- **Scaling:** µV (~43k–56k µV peak-to-peak)
- **Packet loss:** 0%
- **Gaps:** 390 gaps, max 382 ms
- **Root cause:** Windows BLE stack jitter (HCI scheduling, not packet loss)

### Correlation with SDK
- Normalized on channel O1
- Pearson r = **0.9938**
- Note: Amplitude comparison requires multiplying SDK values by 1e6 (V → µV)

---

## 3. ESP32 Bridge Recording

- **Tool:** `scripts/record-esp-vs-sdk.ps1` → `convert-esp32-jsonl.py`
- **Firmware:** ESP32-C5 NimBLE central, `apps/esp32-firmware/`
- **Bridge:** `apps/esp32-bridge/`, baud 921600, JSONL protocol
- **Duration:** 30 s+
- **Samples:** 14584
- **Rate:** 250.2 Hz
- **Output format:** Wide CSV (`timestamp_ms, raw_O1, raw_T3, raw_T4, raw_O2`) in µV
- **Packet loss:** 0%
- **Gaps:** 415–908 gaps, max 154 ms

### Correlation with SDK
- Pearson r = **0.9835**

### Correlation with CLI
- Pearson r = **0.9636**

---

## 4. Gap Analysis

| Pipeline | Gap Count | Max Gap | Threshold | Interpretation |
|----------|-----------|---------|-----------|----------------|
| SDK | ~10 | 4 ms | 8 ms | Reference — negligible |
| CLI | 390 | 382 ms | 8 ms | Windows BLE HCI jitter |
| ESP32 | 415–908 | 154 ms | 8 ms | JSONL parse + file I/O overhead |

**Key insight:** All pipelines maintain **0% packet loss** at the BLE level. Gaps are infrastructure jitter, not dropped EEG packets.

**ESP32 gap root cause (pre-v0.6.0):**
- `DiagnosticsReporter.onEvent` used `await writeFile(..., {flag:'a'})`
- ~35 file open/write/close cycles per second blocked the Node event loop
- Increased serial parse latency → timestamp jitter in LSL

**Fix in v0.6.0:** Replaced per-event `writeFile` with buffered `fs.createWriteStream` + periodic flush.

---

## 5. Scaling & Units

| Pipeline | Raw Unit | Output Unit | Conversion |
|----------|----------|-------------|------------|
| SDK | int24 LE | **Volts** | `raw × (2.4 / 8388607) × (1/16)` |
| CLI | int24 LE | **µV** | `raw × (2.4 / 8388607) × (1e6 / 16)` |
| ESP32 | int24 LE | **µV** | `raw × (2.4 / 8388607) × (1e6 / 16)` |

**Gain = 16** (confirmed experimentally; contradicts earlier assumption of gain=6).

---

## 6. Known Artifacts

### Stale Packets on ESP32 Connect
- First 2–4 packets after `device.connect` contain `8388607` (0x7FFFFF = max int24)
- Indicates ADC saturation / no-contact state from previous session
- **Converter fix:** `convert-esp32-jsonl.py` skips frames where all channels == 8388607
- **Firmware fix pending:** Sequence counter validation or startup delay in `run_startup_sequence`

### SDK 100% Data Loss After Hotswap
- After `hotswap switch` ESP32 → Windows, SDK captures 0–200 samples then stalls
- CLI works fine on the same Windows bond
- **Hypothesis:** Capsule DLL v2.0.40 expects to manage its own pairing/bonding
- **Workaround:** Clean-pair with SDK directly (bypass hotswap-created bond)
- **Status:** Under investigation, not part of this baseline

---

## 7. Acceptance Gates

| Gate | Threshold | SDK | CLI | ESP32 | Status |
|------|-----------|-----|-----|-------|--------|
| Sample rate | 250 ± 5 Hz | 250.0 | 250.6 | 250.2 | ✅ PASS |
| Packet loss | 0% | 0% | 0% | 0% | ✅ PASS |
| Correlation vs SDK | r > 0.95 | — | 0.9938 | 0.9835 | ✅ PASS |
| Max gap | < 500 ms | 4 ms | 382 ms | 154 ms | ✅ PASS |
| Channels | 4 | 4 | 4 | 4 | ✅ PASS |

**OVERALL: ALL GATES PASS ✅**

---

## 8. Reproduction

```powershell
# Full three-way comparison (automated)
.\scripts\record-esp-vs-sdk.ps1 -Duration 60

# Manual validation
python apps/cli/src/tools/validation/sdk-eeg-recorder.py --duration 60 --out sdk.csv
python apps/cli/src/tools/validation/lsl-eeg-recorder.py --duration 60 --out cli.csv --name "Neiry-Headband*"
# ESP32: run bridge, then convert runtime.jsonl
python scripts/convert-esp32-jsonl.py var/logs/esp32-bridge/run_*/runtime.jsonl esp32.csv

# Compare
python apps/cli/src/tools/validation/compare-eeg-csv.py sdk.csv cli.csv --plot
python apps/cli/src/tools/validation/compare-eeg-csv.py sdk.csv esp32.csv --plot
python apps/cli/src/tools/validation/compare-eeg-csv.py cli.csv esp32.csv --plot
```

---

## 9. Changelog Since v0.5.0

### Bridge & Firmware
- `feat(bridge)`: Batch-write `DiagnosticsReporter` — buffered JSONL instead of per-event `writeFile`
- `fix(bridge)`: Stale packet filter in `index.ts` (skip 8388607 saturation frames)
- `fix(bridge)`: Stream start fallback on both `mtu-exchanged` and `services-ready`
- `fix(firmware)`: CCCD first-match guard (`notify_cccd_handle == 0`) → handle 33, not 50
- `fix(firmware)`: BLE repeat pairing, bond clear, larger emit buffer

### Hotswap
- `feat(hotswap)`: ESP32 adapter support — `esp32_c5` cross-platform switching
- `feat(hotswap)`: Remote ESP32 control via serial JSONL (`remote.py`)

### Validation
- `feat(validation)`: Three-way comparison toolchain (`compare-eeg-csv.py`, `record-esp-vs-sdk.ps1`)
- `feat(validation)`: Stale-value filter in `convert-esp32-jsonl.py`
- `fix(validation)`: Timestamp µs → ms division in converter

---

*Baseline locked at tag `v0.6.0`. For updates, create a new baseline document.*
