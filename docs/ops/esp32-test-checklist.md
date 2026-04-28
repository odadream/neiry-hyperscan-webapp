# ESP32 Bridge — Test Checklist & Troubleshooting

> Branch: `feat/esp32-bridge-live-stream`  
> Prepared while you were sleeping. Ready for hardware-in-loop test.

---

## 1. Firmware Flash (one-time)

```powershell
cd apps/esp32-firmware
idf.py build
idf.py -p COM5 flash
```

**Expected:** Build succeeds, flash completes, blue LED on ESP32 (waiting).

---

## 2. Basic Connectivity Test

```powershell
cd apps/esp32-bridge
$env:ESP32_SERIAL_PATH="COM5"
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

## 5. SDK Validation (Data Parity)

To confirm ESP32 data matches SDK:

### A. Record ESP32 baseline
```powershell
# Start ESP32 bridge, run validator
cd apps/cli/src/tools/validation
python validate-esp32-lsl.py --duration 60 > esp32_baseline.txt
```

### B. Record SDK baseline
```powershell
# Stop ESP32 bridge first!
cd apps/cli/src/tools/opi-sniffer
npx tsx sdk-runner.ts --script sdk_ctypes_no_cardio.py
# Manually save SDK output to sdk_baseline.txt
```

### C. Compare
Key metrics to match:
| Metric | ESP32 | SDK |
|--------|-------|-----|
| Sample rate | 250 Hz | 250 Hz |
| Channels | 4 (O1,T3,T4,O2) | 4 |
| Value range | ~±500 µV | ~±500 µV |
| Packet size | 108 bytes | 108 bytes |
| Endianness | Little | Little |

**If values differ:**
- Double-check `parse_int24_le` in firmware
- Verify scaling factor: µV = raw × (2.4 / 8388607) × (1e6 / 6)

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
├── apps/cli/src/tools/validation/validate-esp32-lsl.py
└── scripts/esp-hotswap.ps1
```

---

**Note from agent:** I prepared all code while you slept. I cannot physically flash the ESP32 or press buttons on the headband — but everything is ready for your test run. Start with Step 2 (Basic Connectivity) and work down. If anything fails, the diagnostics events (`diag.alert`, `diag.state`) will tell us exactly where.
