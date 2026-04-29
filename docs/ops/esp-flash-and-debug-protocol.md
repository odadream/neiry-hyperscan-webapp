# ESP32 Flash, Update & Debug Protocol

> **Version:** 1.0  
> **Scope:** ESP32-C5 firmware (`apps/esp32-firmware`) + TypeScript bridge (`apps/esp32-bridge`)  
> **Applies to:** All agents performing firmware builds, flashes, updates, or debug sessions  

## 0. Golden Rules ( memorize these )

| # | Rule | Violation Consequence |
|---|------|----------------------|
| 1 | **Never flash while bridge holds COM port** | `idf.py flash` fails with "Port is busy"; may corrupt flash state |
| 2 | **Never `erase-flash` without explicit approval** | Strips NVS + ALL bonding keys → mandatory re-pairing of ALL headsets |
| 3 | **Always audit bonding state BEFORE flash** | Wrong assumptions about pairing survival waste 10-30 min on re-pairing |
| 4 | **If unsure → clean build** | Incremental build artifacts cause Heisenbugs that are expensive to debug |
| 5 | **Smoke test every flash** | A flash that "succeeded" but broke JSONL output or GATT timing is useless |
| 6 | **One change → one flash → one smoke test** | Batch changes make bisection impossible |

---

## 1. Protocol Overview

```
┌─────────────┐   ┌──────────┐   ┌─────────┐   ┌─────────────┐   ┌──────────┐
│  PRE-FLASH  │ → │  BUILD   │ → │  FLASH  │ → │ POST-FLASH  │ → │  DEBUG   │
│   (audit)   │   │ (compile)│   │ (write) │   │(smoke test) │   │(diagnose)│
└─────────────┘   └──────────┘   └─────────┘   └─────────────┘   └──────────┘
```

**Each phase is MANDATORY.** Skipping POST-FLASH means you have not completed the task.

---

## 2. PRE-FLASH Phase (Checklist)

### 2.1 Environment Verification

```powershell
# Verify ESP-IDF is active and version matches project requirement
idf.py --version
# Expected: ESP-IDF v5.5 or whatever is specified in project docs

# Verify target
python $env:IDF_PATH/tools/idf.py set-target esp32c5
# (only needed once per clean workspace, but safe to re-run)
```

### 2.2 COM Port Audit

```powershell
# List available COM ports
[System.IO.Ports.SerialPort]::GetPortNames()

# Verify the target port is the ESP32 USB Serial/JTAG
# (look for "USB JTAG" in Device Manager)
```

**Port mapping (lab standard):**

| Board | Expected COM | Notes |
|-------|-------------|-------|
| ESP32-C5-DevKitC-1 | COM4 or COM5 | USB Serial/JTAG native |

### 2.3 Release COM Port (Critical)

```powershell
# Kill any process holding the port
Get-Process | Where-Object { $_.ProcessName -match "node|tsx|python" }
# If bridge or monitor is running:
#   - Bridge: Ctrl+C in terminal OR `Stop-Process -Name node`
#   - Monitor: Ctrl+]` then `q` in idf monitor

# Double-check port is free
$port = New-Object System.IO.Ports.SerialPort "COM5",921600
$port.Open(); $port.Close(); Write-Host "Port is free"
```

### 2.4 Bonding State Audit

```powershell
# Check current bonding state
python apps/cli/src/tools/hotswap/hotswap.py status
```

**Decision matrix:**

| Hotswap State | Action Required Before Flash |
|---------------|------------------------------|
| `bonded_to: esp32_c5` | None. Bonding will survive standard flash. |
| `bonded_to: windows_intel` | **Decision point:** If flashing firmware changes bonding logic or `ble_hs_cfg`, bonding MAY survive, but expect need for hotswap after flash. |
| `bonded_to: null / not_bonded` | None. Device will pair fresh after flash. |
| Cross-platform use expected | Prepare hotswap script BEFORE flash. |

**Bonding Persistence Rules:**
- `idf.py flash` (standard): **Preserves NVS** → bonding survives.
- `idf.py erase-flash`: **Destroys NVS** → all bonding keys lost.
- NVS auto-erase: Only if `nvs_flash_init()` returns `NO_FREE_PAGES` or `NEW_VERSION_FOUND` (rare; visible in monitor boot log).

### 2.5 Headband State Check

| LED State | Meaning | Required Action |
|-----------|---------|----------------|
| OFF | Powered off | Short press 2 sec to power ON |
| Slow blink | ON, advertising | OK for connect if already bonded |
| Fast blink | **Pairing mode** | Required for FIRST pair or after bonding loss |
| Solid green | Streaming | Disconnect before hotswap/flash if needed |

**Agent Rule:** If the next step after flash requires re-pairing, put headband in pairing mode NOW (long press ~5 sec until fast blink). Do not wait until connect fails.

### 2.6 Pre-Flash Checklist (tick before proceeding)

- [ ] `idf.py` responds with correct version
- [ ] COM port identified and free (no bridge, no monitor, no Python holding it)
- [ ] Bonding state audited (`hotswap.py status` output captured)
- [ ] Headband powered ON (or in pairing mode if re-pairing expected)
- [ ] If doing clean build: `idf.py fullclean` decision made consciously

---

## 3. BUILD Phase

### 3.1 Clean vs Incremental Build Decision

| Situation | Build Type | Time | Command |
|-----------|-----------|------|---------|
| Only `app_main.c` changed, no `sdkconfig` changes, same IDF version | **Incremental** | 10-30s | `idf.py build` |
| ESP-IDF version changed, `sdkconfig` modified, new components added, linker errors seen, `git pull` with many changes, OR **any doubt** | **Clean** | 2-3 min | `idf.py fullclean` then `idf.py build` |

**Agent Rule:** When in doubt, perform clean build. The 2-minute penalty is negligible compared to debugging Heisenbugs from stale object files.

### 3.2 Clean Build Procedure

```powershell
cd apps/esp32-firmware

# 1. Full clean
idf.py fullclean

# 2. Set target (safe to re-run)
idf.py set-target esp32c5

# 3. Build
idf.py build
```

**Expected output:**
- `Project build complete`
- App binary size < 1 MB (fits in 2 MB flash with partitions)
- No linker errors (`undefined reference`, `region 'iram0_0_seg' overflowed`, etc.)

### 3.3 Incremental Build Procedure

```powershell
cd apps/esp32-firmware
idf.py build
```

**Watch for:** CMake re-running configuration (should NOT happen if only `.c` files changed). If CMake re-runs, treat as warning — something else changed.

### 3.4 Build Failure Triage

| Error | Cause | Fix |
|-------|-------|-----|
| `iram0_0_seg overflowed` | Code too large for IRAM | Move functions to DRAM, reduce optimization, or shrink code |
| `undefined reference to '...'` | Missing component or header | Check `CMakeLists.txt` component requirements |
| `ninja: error: rebuilding 'build.ninja'` | Stale CMake cache | `idf.py fullclean` and rebuild |
| `Python environment mismatch` | Wrong IDF Python env | Re-run `export.ps1` from IDF directory |

---

## 4. FLASH Phase

### 4.1 Standard Flash (Recommended)

```powershell
cd apps/esp32-firmware
idf.py -p COM5 flash
```

**What happens:**
1. `esptool.py` connects to bootloader
2. Erases and writes:
   - `bootloader.bin` @ `0x2000`
   - `partition-table.bin` @ `0x8000`
   - `neiry_esp32_ble_bridge.bin` @ `0x10000`
3. Hard-resets ESP32 via RTS line
4. Bootloader starts new firmware

**Expected console output:**
```
Writing at 0x00010000... (100 %)
Wrote 753664 bytes (342123 compressed) at 0x00010000 in 5.2 seconds
Hash of data verified.
Leaving...
Hard resetting via RTS pin...
Done
```

### 4.2 Full Erase Flash (Explicit Approval Required)

```powershell
# ⚠️ DESTROYS ALL BONDING KEYS AND NVS DATA
idf.py erase-flash
idf.py -p COM5 flash
```

**When to use:**
- Corrupted NVS causing boot loops
- Bonding keys inconsistency that `bond.clear` cannot fix
- Switching to a completely different firmware partition scheme
- Explicit user request for factory reset

**When NOT to use:**
- Routine firmware update
- Code changes in `app_main.c`
- Debugging connection issues (use `bond.clear` instead)

### 4.3 Flash Verification

After flash completes, verify:
1. No `Failed to write` or `Invalid head of packet` errors
2. All three binaries written successfully
3. ESP32 performs hard reset automatically

If flash fails mid-way:
- Check USB cable (must be data cable, not charge-only)
- Lower baud rate: `idf.py -p COM5 -b 115200 flash`
- Press BOOT button during "Connecting..." if auto-reset fails

---

## 5. POST-FLASH Phase (Mandatory Smoke Test)

### 5.1 Bridge Startup & `bridge.ready` Detection

```powershell
cd apps/esp32-bridge
$env:ESP32_SERIAL_PATH="COM5"
$env:ESP32_TARGET_MACS="fc:e3:27:df:34:61"
npm run dev
```

**Expected event sequence (within 10 seconds):**

```jsonl
{"type":"bridge.ready","ts":"..."}
{"type":"pong","ts":"..."}
{"type":"scan.result","ts":"...","payload":{"mac":"fc:e3:27:df:34:61",...}}
{"type":"device.connected","ts":"...","deviceMac":"fc:e3:27:df:34:61"}
{"type":"diag.state","ts":"...","payload":{"state":"services-ready","reason":"gatt-ready"}}
{"type":"diag.state","ts":"...","payload":{"state":"mtu-exchanged","reason":"gatt-mtu-ready"}}
{"type":"diag.state","ts":"...","payload":{"state":"encrypted","reason":"security-established"}}
{"type":"stream.packet","ts":"...","deviceMac":"fc:e3:27:df:34:61","payload":{"frames":[...]}}
```

**`bridge.ready` protocol:**
- Bridge waits up to **10 seconds** for `bridge.ready`
- If missed: fallback to `ping` command
- If `ping` fails: serial port issue — go to DEBUG phase

### 5.2 Event Sequence Failure Triage

| Missing Event | Symptom | Likely Cause | Fix |
|---------------|---------|--------------|-----|
| `bridge.ready` | Bridge times out, falls back to ping | COM port wrong, firmware crash, power issue | Check COM in Device Manager; open `idf.py monitor` to see boot log |
| `scan.result` | No headband found | Headband OFF, bonded elsewhere, out of range | Power on headband; check LED; if bonded elsewhere → hotswap or pairing mode |
| `device.connected` | Scan results but no connect | Bonding mismatch, pairing mode not active | Long-press headband ~5s for fast blink; run `bond.clear` if bonded elsewhere |
| `services-ready` | Connected but 0 services | Bonded to different adapter | `hotswap.py pair --device <MAC> --adapter esp32_c5` |
| `encrypted` | Services ready but no encryption | Pairing mode not used for first bond | Put in pairing mode, retry |
| `stream.packet` | All states OK, no EEG | Startup sequence failed, CCCD not written | Check `diag.alert` for `STARTUP_SEQUENCE_FAILED`; verify write_handle in firmware |

### 5.3 JSON Serial Corruption Detection

**Symptom:** Lines like:
```jsonl
{"type":"diag.state","ts":"...","payload":{"state":"scannin{"type":"diag.tick","ts":"..."}}
```

**Root cause:** `emit_serial_json()` uses `vprintf` + `fflush` under mutex, but USB CDC driver may batch output. Concurrent rapid calls from `update_led_pattern()` (50ms) and `emit_diag_tick()` (modulo 5s) can interleave at driver level.

**Immediate check after flash:**
```powershell
# Look for corrupted lines in bridge log
Select-String -Path "var/logs/esp32-bridge/*.jsonl" -Pattern "type.*type"
```

**If corruption detected:**
1. Note it in task log
2. Apply firmware fix: add `vTaskDelay(pdMS_TO_TICKS(1))` after `fflush(stdout)` in `emit_serial_json`, OR implement a dedicated serial output queue task
3. Rebuild + reflash + re-test

### 5.4 LSL Smoke Test (Final Gate)

With bridge running and `stream.packet` flowing:

```powershell
cd apps/cli/src/tools/validation
python validate-esp32-lsl.py --duration 30
```

**PASS criteria:**
- Effective rate: 250 Hz ± 5 Hz
- Channels: 4 (O1, T3, T4, O2)
- Value range: ~±500 µV (or raw int24 range if pre-scaling)
- No gaps > 40 ms
- **OVERALL: PASS**

**If FAIL:**
- Check `diag.tick` silenceMs — should be < 4000
- Check `diag.alert` for `SILENCE_TIMEOUT`
- Check `stream.packet` frames array size (should be 8 frames × 4 channels)
- Go to DEBUG phase

### 5.5 Post-Flash Checklist

- [ ] `bridge.ready` received within 10s (or ping acknowledged)
- [ ] `device.connected` received for target MAC
- [ ] `diag.state: encrypted` received (or device was already bonded)
- [ ] `stream.packet` flowing with valid frames
- [ ] `validate-esp32-lsl.py` returns OVERALL: PASS
- [ ] No JSON line corruption in logs
- [ ] Bonding state consistent with pre-flash expectation

---

## 6. DEBUG Phase

### 6.1 Direct Serial Monitor (No Bridge)

```powershell
cd apps/esp32-firmware
idf.py -p COM5 monitor
```

**Use when:**
- `bridge.ready` not detected
- Suspected firmware crash
- Need to see early boot logs (before bridge connects)

**Key boot log markers:**
```
I (0) cpu_start: Starting scheduler      ← FreeRTOS started
I (500) NimBLE: BLE Host Task Started    ← NimBLE initialized
I (600) app_main: Ready event emitted    ← bridge.ready should follow
```

**Exit monitor:** `Ctrl+]` then `q`

### 6.2 Bonding Recovery Protocol

```
Headband not connecting after flash?
│
├─ LED OFF? ──→ Power on (short press 2 sec)
│
├─ LED slow blink? ──→ Bonded elsewhere or not bonded
│   ├─ hotswap.py status shows bonded_to != esp32_c5?
│   │   └─→ Put in pairing mode → hotswap.py pair --device <MAC> --adapter esp32_c5
│   └─ bonded_to == esp32_c5?
│       └─→ ESP32 bonding lost (NVS erased?) → Re-pair
│
├─ LED fast blink? ──→ In pairing mode, should connect
│   └─→ If still no connect, check ESP32 scan (RF interference?)
│
└─ Connected but 0 services?
    └─→ Bonded to different adapter → Pairing mode + re-pair required
```

### 6.3 HotSwap Procedure (ESP32 ↔ Windows)

**ESP32 → Windows:**
```powershell
.\scripts\esp-hotswap.ps1 -DeviceMac "fc:e3:27:df:34:61" -ToAdapter "windows_intel"
```

**Windows → ESP32:**
```powershell
.\scripts\esp-hotswap.ps1 -DeviceMac "fc:e3:27:df:34:61" -ToAdapter "esp32_c5"
```

**Manual (if script fails):**
1. Stop bridge (Ctrl+C)
2. Put headband in pairing mode (fast blink)
3. `python apps/cli/src/tools/hotswap/hotswap.py pair --device <MAC> --adapter esp32_c5`
4. Start bridge

### 6.4 Comparative Validation (Deep Debug)

If LSL smoke test passes but data quality is suspect:

```powershell
# Record ESP32 vs SDK side-by-side
.\scripts\run-comparison-test.ps1 -Duration 60
```

**Interpretation:**
- PTP ratio > 0.95: scaling correct
- Mean diff < 50 µV: noise floor acceptable
- Effective SR within 0.5 Hz: timing stable

---

## 7. Update Workflow (Firmware + Bridge Together)

When both firmware and bridge code change:

```
1. STOP bridge (release COM port)
2. FLASH new firmware (follow protocol above)
3. BUILD bridge if TS code changed:
   cd apps/esp32-bridge && npm run build
4. START bridge with new firmware
5. RUN smoke test (Section 5)
6. If PASS → commit both changes together
7. If FAIL → determine which layer broke (firmware vs bridge)
   - Use idf.py monitor to isolate firmware issues
   - Use bridge logs to isolate TS issues
```

**Never commit firmware changes without passing smoke test.**

---

## 8. Agent Decision Tree

```
User asks: "Прошей ESP" / "Flash ESP" / "Update firmware"
│
├─ 1. Execute PRE-FLASH checklist (Section 2)
├─ 2. Determine clean vs incremental (Section 3.1)
├─ 3. Build
├─ 4. Flash
├─ 5. Execute POST-FLASH smoke test (Section 5)
│   ├─ PASS? → Report success, summarize bonding state
│   └─ FAIL? → Enter DEBUG phase (Section 6)
│       ├─ Fix identified in firmware? → Return to step 3 (clean build)
│       ├─ Fix identified in bridge? → Update bridge, restart from step 4
│       └─ Bonding issue? → Execute bonding recovery (Section 6.2)
└─ 6. Document results in task log
```

---

## 9. Quick Reference: Commands

| Task | Command |
|------|---------|
| Activate IDF | `. $env:IDF_PATH/export.ps1` |
| Clean build | `idf.py fullclean && idf.py set-target esp32c5 && idf.py build` |
| Incremental build | `idf.py build` |
| Flash | `idf.py -p COM5 flash` |
| Monitor | `idf.py -p COM5 monitor` |
| Full erase | `idf.py erase-flash && idf.py -p COM5 flash` |
| Bridge dev | `cd apps/esp32-bridge; $env:ESP32_SERIAL_PATH="COM5"; npm run dev` |
| LSL validate | `python apps/cli/src/tools/validation/validate-esp32-lsl.py --duration 30` |
| Hotswap status | `python apps/cli/src/tools/hotswap/hotswap.py status` |
| Hotswap pair | `python apps/cli/src/tools/hotswap/hotswap.py pair --device <MAC> --adapter esp32_c5` |

---

## 10. Version History

| Date | Version | Changes |
|------|---------|---------|
| 2026-04-29 | 1.0 | Initial protocol covering flash/build/debug/bonding/serial corruption |
