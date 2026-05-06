# ESP32 Bridge — Test Checklist & Troubleshooting

> **Единый план полного лабораторного стека** (лаунчер, слои, Dashboard): [`lab-pipeline-runbook.md`](lab-pipeline-runbook.md).  
> **For the complete flash/build/debug protocol, see:** `docs/ops/esp-flash-and-debug-protocol.md`  
> **All agents MUST follow the protocol when flashing or updating firmware.**

> Branch note: исторически `feat/esp32-bridge-live-stream`; проверяйте актуальную ветку в `git`.

---

## 1. Firmware Flash (one-time)

```powershell
cd apps/esp32-firmware
. .\..\..\scripts\esp-idf-env.ps1
idf build
idf -p COM4 flash
```

**Expected:** Build succeeds, flash completes, blue LED on ESP32 (waiting).

---

## 2. Basic Connectivity Test

```powershell
cd apps/esp32-bridge
$env:ESP32_SERIAL_PATH="COM4"
$env:ESP32_TARGET_MACS="fc:e3:27:df:34:61"
npm run dev
```

**Watch serial output for:**
- `bridge.ready` — firmware booted
- `scan.result` — headband found (yellow blinking LED on ESP32)
- `device.connected` — connection established (green LED solid)
- `diag.state: services-ready` — GATT discovered
- `diag.state: encrypted` — bonding succeeded
- `diag.state: conn-updated` — connection params applied
- `stream.packet` — EEG data flowing (green pulsing LED)

**If no `scan.result`:**
- Is headband ON? (slow green blink)
- Is headband in pairing mode? (fast green blink) — **REQUIRED for first ESP32 pair**

**If `device.connected` but no `services-ready`:**
- Headband may be bonded to Windows. Use hotswap (step 4) or power-cycle headband into pairing mode.

---

## 3. LSL Stream Validation

With bridge running (data flowing), open **second** terminal:

```powershell
cd apps/cli/src/tools/validation
python validate-esp32-lsl.py --duration 30
```

**Expected:**
```
Effective rate: 250.0 Hz (target: 250 Hz)  [PASS]
Channels: 4                                   [PASS]
ch0:   -412.3 ..   389.7 µV  [PASS]
ch1:   -398.1 ..   401.2 µV  [PASS]
ch2:   -405.5 ..   395.4 µV  [PASS]
ch3:   -421.0 ..   380.9 µV  [PASS]
No significant gaps detected                 [PASS]
OVERALL: PASS
```

**If rate is low (<200 Hz):**
- Check connection params: `diag.state: conn-updated` should appear
- Check MTU: `diag.state: mtu-exchanged` should appear
- Check serial baud rate: must be 921600

**If channels show all zeros:**
- Firmware is not parsing EEG correctly. Check `stream.packet` payload has `frames` array.

---

## 4. HotSwap: ESP32 ↔ Windows Intel

### ESP32 → Windows Intel

```powershell
.\scripts\esp-hotswap.ps1 -DeviceMac "fc:e3:27:df:34:61" -ToAdapter "windows_intel"
```

**What it does:**
1. Sends `bond.clear` to ESP32 (erases bonding keys)
2. Stops ESP32 bridge
3. Waits for you to put headband in pairing mode
4. Runs hotswap pair with Windows Intel

### Windows Intel → ESP32

```powershell
.\scripts\esp-hotswap.ps1 -DeviceMac "fc:e3:27:df:34:61" -ToAdapter "esp32_c5"
```

**What it does:**
1. Disconnects headband from Windows
2. Removes Windows bonding
3. Waits for pairing mode
4. Starts ESP32 bridge (auto-connects)

---

## 5. Comparative Validation (SDK vs CLI vs ESP32)

### Automated Comparison Script

Run all three pipelines sequentially and compare:

```powershell
.\scripts\run-comparison-test.ps1 -Duration 60
```

**What it does:**
1. Records SDK EEG to `var/data/comparison/sdk_60s_<timestamp>.csv`
2. Records CLI EEG to `var/data/comparison/cli_60s_<timestamp>.csv`
3. Records ESP32 EEG to `var/data/comparison/esp_60s_<timestamp>.csv`
4. Prints pairwise statistics and cross-correlation

**Output example:**
```
=== SDK ===
  Samples:      15000
  Channels:     4
  Duration:     60.02s
  Effective SR: 249.92 Hz
  Gaps >2x:     0
=== CLI ===
  Samples:      14998
  ...
=== COMPARISON (SDK vs CLI) ===
  Sample count:   15000 vs 14998  (diff=2)
  Effective SR:   249.92 vs 249.89 Hz
  Per-channel comparison:
    O1: mean_diff=   12.34  std_diff=    8.21  ptp_ratio=0.987
```

### Manual Recording

#### SDK Recorder
```powershell
cd apps/cli/src/tools/validation
python sdk-eeg-recorder.py --duration 60 --out sdk_60s.csv --bipolar
```

#### CLI Recorder (via LSL)
```powershell
# Terminal 1: start CLI
npx tsx apps/cli/src/core/index.ts --auto --max-devices 1 --duration 60

# Terminal 2: record LSL
python apps/cli/src/tools/validation/lsl-eeg-recorder.py --duration 60 --out cli_60s.csv --name "Neiry-Headband*"
```

#### ESP32 Recorder (via LSL)
```powershell
# Terminal 1: start bridge
$env:ESP32_SERIAL_PATH="COM4"
npm run dev --prefix apps/esp32-bridge

# Terminal 2: record LSL
python apps/cli/src/tools/validation/lsl-eeg-recorder.py --duration 60 --out esp_60s.csv --name "Neiry-ESP32*"
```

### Compare Two CSVs
```powershell
python apps/cli/src/tools/validation/compare-eeg-csv.py sdk_60s.csv cli_60s.csv --plot
```

### Key Metrics to Match
| Metric | ESP32 | CLI | SDK |
|--------|-------|-----|-----|
| Sample rate | 250 Hz | 250 Hz | 250 Hz |
| Channels | 4 (O1,T3,T4,O2) | 4 | 4 |
| Value range | ~±500 µV | ~±500 µV | ~±500 µV |
| Packet size | 108 bytes | 108 bytes | 108 bytes |
| Endianness | Little | Little | Little |

**If values differ:**
- Double-check `parse_int24_le` in firmware
- Verify scaling factor: µV = raw × (2.4 / 8388607) × (1e6 / 16)  *(gain=16 for Headband Pro)*

---

## 6. Troubleshooting Quick-Reference

| Symptom | Cause | Fix |
|---------|-------|-----|
| 0 services after connect | Bonded to different adapter | `bond.clear` on old adapter + pairing mode |
| Connected but no stream | CCCD not written | Check `CCCD_WRITE_FAILED` alert in logs |
| Stream stops after 4s | Silence timeout triggers reconnect | Check if headband still streaming (LED solid) |
| Reconnect loop | Random address changed | Fresh scan before connect (firmware does this) |
| `SECURITY_INIT_FAILED` | Headband not in pairing mode | Long-press button ~5s until fast blink |
| LSL stream not found | Gateway not running | Start Gateway first, then bridge |
| LSL rate ~30 Hz | Only 1 frame per packet sent | Check firmware sends batch `frames` array |

---

## 7. Files Changed

```
feat/esp32-bridge-live-stream
├── apps/esp32-firmware/main/app_main.c
├── apps/esp32-bridge/src/index.ts
├── apps/esp32-bridge/src/protocol.ts
├── apps/esp32-bridge/src/services/lsl-exporter.ts
├── apps/esp32-bridge/src/transport/gateway-client.ts
├── apps/esp32-bridge/src/transport/serial-transport.ts
├── apps/cli/src/tools/hotswap/lib/state.py
├── apps/cli/src/tools/validation/
│   ├── validate-esp32-lsl.py
│   ├── sdk-eeg-recorder.py
│   ├── lsl-eeg-recorder.py
│   └── compare-eeg-csv.py
├── scripts/esp-hotswap.ps1
└── scripts/run-comparison-test.ps1
```

---

**Note from agent:** I prepared all code while you slept. I cannot physically flash the ESP32 or press buttons on the headband — but everything is ready for your test run. Start with Step 2 (Basic Connectivity) and work down. If anything fails, the diagnostics events (`diag.alert`, `diag.state`) will tell us exactly where.
