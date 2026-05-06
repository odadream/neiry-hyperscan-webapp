# Golden Rules — Neiry Hyperscan System

> **Agent MUST read this document BEFORE writing code, flashing firmware, or changing BLE/LSL/ESP32 configuration.**
>
> Every rule here was paid for with hours of debugging, dead devices, and corrupted data. Ignoring them burns tokens and time.

---

## Table of Contents

1. [Agent Onboarding — Do These First](#1-agent-onboarding--do-these-first)
2. [Pre-Session Checklist](#2-pre-session-checklist)
3. [Decision Trees](#3-decision-trees)
4. [Golden Rules by Subsystem](#4-golden-rules-by-subsystem)
5. [Anti-Patterns — NEVER Do This](#5-anti-patterns--never-do-this)
6. [Validation Gates — Before Merge](#6-validation-gates--before-merge)
7. [Quick Reference](#7-quick-reference)
8. [Open Blockers](#8-open-blockers)

---

## 1. Agent Onboarding — Do These First

Before touching any code, run through this list. It prevents 80% of repeat mistakes.

### 1.1 Read the Context
- [ ] Read `AGENTS.md` (root) — project structure, directory rules, critical conventions
- [ ] Read `docs/devices/headband-pro.md` — hardware specs, packet format, scaling
- [ ] Read `docs/ops/esp-flash-and-debug-protocol.md` — if touching ESP32 firmware
- [ ] Read `docs/research/esp32-sdk-cli-baseline-2026-05-02.md` — latest baseline
- [ ] Check `.kimi/DECISIONS.md` — architectural decisions that constrain solutions

### 1.2 Know the Devices
- [ ] Verify which headset(s) you are working with by MAC / serial / label (see Quick Reference)
- [ ] Check `hotswap.py status` to see bonding state and adapter assignment
- [ ] Confirm battery level — if < 50%, charge before any session
- [ ] Know the LED state meanings (see Quick Reference)

### 1.3 Check Environment
- [ ] Is ESP32 on COM4? Run `com-port-guard.ps1` to verify it's free
- [ ] Is Python relay running? `python scripts/serial-relay.py COM4 5555`
- [ ] Are there stale Node/Python processes? `Get-Process | Where-Object { $_.ProcessName -match "node|python" }`
- [ ] Is only ONE process holding BLE? Windows allows only one active BLE connection per device

### 1.4 Verify Scaling Baseline
- [ ] Current bridge scaling: `UV_SCALE = 2.53e-6` (empirical, matches SDK)
- [ ] If you change scaling, you MUST update: `apps/esp32-bridge/src/index.ts`, `apps/cli/src/tools/validation/esp32-jsonl-to-csv.py`, and baseline docs
- [ ] Bandpower is scale-invariant (relative power), but amplitude comparison is NOT

---

## 2. Pre-Session Checklist

Use this before EVERY recording session, test, or firmware flash. **Полный порядок запуска лабораторного стека (слой за слоем, лаунчер, выключение):** [`lab-pipeline-runbook.md`](lab-pipeline-runbook.md).

```markdown
□ Devices charged (> 50%)
□ Devices in correct bonding state (check `hotswap.py status`)
□ If cross-platform switch needed: remove old bond → pairing mode → re-pair
□ No other process holds BLE (SDK, CLI, another bridge instance)
□ COM4 free (if using ESP32)
□ Python relay running (if using ESP32 on Windows)
□ ESP32 firmware is clean build (if flashing: `idf.py fullclean` first)
□ DTR=false, RTS=false in bridge serial config
□ LSL streams will be captured with `resolve_streams()` not `resolve_byprop()`
□ Destination directory exists and has space
```

---

## 3. Decision Trees

### 3.1 Device Not Found / Not Connecting

```
Device not in scan?
  └─ LED off? → Power on (short press 2 sec) → LED slow blink
  └─ LED slow blink? → Already bonded elsewhere → Check `hotswap.py status` bonded_to
  └─ LED fast blink? → In pairing mode → Should be visible; check adapter
  └─ LED solid? → Already streaming → Disconnect first (0x02 GO_IDLE)

Connect succeeds but 0 services?
  └─ bonded_to != current adapter → Cross-platform conflict
  └─ Solution: `hotswap.py pair --device <MAC> --adapter <ADAPTER>`

Connection drops during streaming?
  └─ LED went off? → Battery dead → Charge
  └─ LED slow blink? → Device rebooted → Reconnect
  └─ LED solid on other MAC? → Wrong device selected
  └─ Process killed? → Device stuck in streaming → Power cycle or `--release`
```

### 3.2 ESP32 Not Seeing Devices

```
ESP32 scan finds 0 devices?
  └─ COM4 open/close reset ESP32? → Yes, USB Serial/JTAG triggers reset
  └─ Headsets stuck after reset? → Power cycle each headset (long press 5s, short press 2s)
  └─ Headsets in pairing mode? → NOT required if bonding keys intact on ESP32
  └─ Firmware clean build? → `idf.py fullclean` if behavior is weird
  └─ 2M PHY enabled? → Revert! Headband Pro does NOT support 2M PHY
```

### 3.3 LSL Streams Not Discovering

```
LSL resolve returns 0 streams?
  └─ Same Python parent spawned both processes? → Use Start-Process -NoNewWindow
  └─ Using resolve_byprop("name")? → Switch to resolve_streams() + filter
  └─ Stream from this process? → resolve_byprop works intra-process
  └─ Firewall blocking multicast? → Check Windows Defender / add exception
  └─ Outlet destroyed? → Check bridge logs for create/destroy events
```

### 3.4 Scaling Mismatch with SDK

```
Bridge mean is 1000× different from SDK?
  └─ Using theoretical 0.01788? → Switch to empirical 2.53e-6
  └─ Comparing sequential recordings? → Correlation near-zero is EXPECTED
  └─ Need amplitude validation? → Record SIMULTANEOUSLY (same device, both pipelines)
  └─ Bandpower comparison? → Scaling doesn't matter; relative power is invariant
```

### 3.5 Data Gaps / Packet Loss

```
Gaps detected in recording?
  └─ SDK gaps? → Normal ~0.3% loss; USB scheduling, not BLE loss
  └─ ESP32 gaps? → LSL/Windows jitter, NOT BLE packet loss
  └─ Gap count > 5000 / 5min? → Check connection interval (should be ~15ms)
  └─ Max gap > 500ms? → Check for blocking I/O in bridge (writeFile, unbuffered logs)
  └─ Using time-interval loss detection? → WRONG; use BLE counter diff instead
```

---

## 4. Golden Rules by Subsystem

### 4.1 BLE / Headband Pro

| # | Rule | Evidence |
|---|------|----------|
| 1 | **One bond only.** Headband Pro stores exactly one LTK. Cross-platform switch ALWAYS requires pairing mode. | `AGENTS.md` Bonding Rules |
| 2 | **Listener BEFORE startNotifications.** Attach `characteristicvaluechanged` event listener BEFORE calling `startNotifications()`. | First notifications lost otherwise |
| 3 | **Use `getDevices()`, not `requestDevice()`.** `requestDevice()` returns only the first match — non-deterministic for multi-device. | `device-manager.ts` fix |
| 4 | **3-second grace period after disconnect.** Never reconnect immediately after `gatt.disconnect()`; wait 3s for Windows BLE stack cleanup. | Connection timeout failures |
| 5 | **Check battery before multi-device.** Device with < 10% battery will drop at ~7 min into session. | Device 822204 died at 7 min |
| 6 | **Per-mode watchdog timeouts.** 10s for 1-device, 60s for multi-device. Windows BLE delays packet delivery under load. | Synchronous reconnects every 23s |
| 7 | **Graceful shutdown protocol.** Send `0x02 GO_IDLE` → stop notifications → disconnect → wait 3s → release lock. | Abrupt kill leaves device streaming |

### 4.2 ESP32 Firmware

| # | Rule | Evidence |
|---|------|----------|
| 1 | **Never use global singleton state for multi-device.** Use `session_t sessions[MAX_DEVICES]` and route all callbacks through `find_session_by_conn()`. | Second connection corrupted first device's stream |
| 2 | **Never `fflush(stdout)` in hot path.** Use `setvbuf(stdout, NULL, _IOLBF, 0)` at boot. Per-line fflush blocked 16% CPU at 1 device, 49% at 3 devices. | 154–382 ms gaps pre-v0.6.0 |
| 3 | **Guard CCCD handle assignment.** Initialize to 0 and check `notify_cccd_handle == 0` before storing. First match only. | Enabled notifications on wrong characteristic |
| 4 | **Implement connection param watchdog.** Headband Pro overrides interval to ~60ms. If `itvl > 12`, re-request up to 3 times. | 3-device rate capped at 95–125 Hz |
| 5 | **Never use blocking `vTaskDelay` for per-device transitions.** Use deferred timestamps (`security_initiate_due_us`). | 200ms serialized all session maintenance |
| 6 | **All error states need recovery paths.** `LED_ERROR` must transition back to `LED_WAITING` when BLE stack is idle. | LED stuck in red blink permanently |
| 7 | **Whitelist expected error codes.** `rc=2` (`BLE_HS_EALREADY`) for MTU exchange is normal — do not alert. | False alarms on MTU exchange |
| 8 | **Treat `EBUSY`/`EALREADY` as deferrable, not fatal.** Add to deferred connect queue and retry via event loop. | Connect slot burned on race condition |
| 9 | **Host-idle failsafe.** If host idle for N seconds, drop stale sessions and return to `LED_WAITING`. | Red LED latched, reconnect loops burned power |
| 10 | **Clean build on Heisenbugs.** `idf.py fullclean` before flash if behavior is unexpected. | Incremental build artifacts caused random bugs |
| 11 | **No 2M PHY / DLE for Headband Pro.** Firmware uses default 1M PHY only. | Connection failures after PHY optimization |
| 12 | **Wait for services-ready before stream start.** Never auto-start immediately after connect. | Stream started but no packets arrived |

### 4.3 Bridge / Node.js

| # | Rule | Evidence |
|---|------|----------|
| 1 | **DTR=false, RTS=false for ESP32 auto-reset boards.** `DTR=true` pulls GPIO0 LOW → download mode. | `waiting for download` on every open |
| 2 | **Use Python TCP relay for ESP32-C5 on Windows.** `serialport` v13 reads zero bytes from USB Serial/JTAG. Python `pyserial` works. | Bridge received zero bytes |
| 3 | **Batch LSL pushes, never per-sample.** Accumulate N samples, push chunk. 750 `pushSample` calls/sec choked Python IPC. | IPC bottleneck at 3 devices |
| 4 | **Buffered streams for high-frequency logging.** `fs.createWriteStream` + periodic flush. Never `writeFile` per event. | 154ms gaps from file I/O blocking |
| 5 | **Drain stdout AND stderr from Python subprocesses.** Undrained pipes deadlock under load. | `lsl-exporter.ts` stdout handler |
| 6 | **Guard `stdin.write` against destroyed socket/port.** Check `socket.destroyed` / `port.isOpen` before writing. | `ERR_STREAM_DESTROYED` crash |
| 7 | **Filter sentinel values at ingress.** Skip frames where all channels == `8388607` (max int24 / ADC saturation). | First packets skewed metrics |
| 8 | **JSON guard on serial parser.** Require `{"` prefix, not just `{`. Random binary bytes starting with `{` crash `JSON.parse`. | Parser threw on corrupted data |
| 9 | **Search from index+1 in resync loops.** `indexOf(BINARY_MAGIC, 1)` not `indexOf(BINARY_MAGIC, 0)`. | 100% CPU infinite loop |
| 10 | **1-byte resync for binary frames.** On checksum failure, shift buffer by 1 byte — do not discard whole buffer. | Total stream loss on single corrupt frame |
| 11 | **Respect `remainingSlots`, not `>= 1`.** `buildConnectCommands` must allow multiple parallel connections. | Only 1 device connected despite maxDevices=3 |
| 12 | **TTL on all inflight operations.** `inflightConnect` expires after 5000ms. Stale records block slots forever. | Connect slot permanently blocked |

### 4.4 SDK / Capsule DLL

| # | Rule | Evidence |
|---|------|----------|
| 1 | **Never use `ctypes` on `CapsuleClient.dll`.** It's a .NET assembly. Use `pythonnet` or C# interop. | Access violation crash |
| 2 | **Clean-pair before SDK use if device was on CLI/ESP32.** SDK expects to manage its own bonding. Hotswap-created bonds confuse it. | 0–200 samples then stall |
| 3 | **SDK `get_raw_value()` is NOT µV.** Unknown unit — possibly normalized fraction or mV. Use empirical factor `2.53e-6`. | 7000× mismatch with theoretical formula |
| 4 | **PPG/LED activation is SDK-only.** CLI cannot replicate LED activation. Use SDK for PPG experiments. | ETW analysis deferred |
| 5 | **Adapter swap requires re-pairing.** Changing BT USB dongle invalidates existing Windows bond. | SDK scan finds 0 devices |
| 6 | **Avoid iterating `DeviceInfoList`.** Direct access by serial is safer; list iteration crashes intermittently. | ctypes null pointer access |

### 4.5 LSL / Windows

| # | Rule | Evidence |
|---|------|----------|
| 1 | **Use `resolve_streams()` first, `resolve_byprop()` fallback.** Windows multicast is flaky for `resolve_byprop`. | LSL discovery fails across processes |
| 2 | **`Start-Process -NoNewWindow`, not `subprocess.Popen`.** Children share job object and conflict on multicast UDP sockets. | Two liblsl processes from same parent deadlock |
| 3 | **Sequential resolve, not parallel.** Multiple `resolve_byprop` in parallel hang on Windows. | `lsl_reader.py` fix |
| 4 | **Independent process trees for LSL tools.** Every `pylsl` process must be in its own process tree. | `scripts/start-services.ps1` pattern |

### 4.6 Scaling / Data Integrity

| # | Rule | Evidence |
|---|------|----------|
| 1 | **Verify endianness empirically.** Device sends little-endian; docs say big-endian. | Parser fix for device 822058 |
| 2 | **Derive gain experimentally.** Headband Pro gain = 16, not 6. | 5× amplitude error pre-fix |
| 3 | **Validate scaling against SDK reference.** When mismatch > 2×, derive empirical factor and document uncertainty. | `UV_SCALE = 2.53e-6` adoption |
| 4 | **Use sequence counters, not time intervals, for loss detection.** Windows BLE jitter causes false 30% loss with time-based heuristics. | Counter diff shows true 0% loss |
| 5 | **Validate frame counts.** 8 frames × 4 channels = 32 samples per packet. ~31 pkt/s = ~250 Hz. | Only last frame kept → 87.5% data loss |
| 6 | **Match SDK output format.** Implement bipolar derivation (O1-T3, O2-T4) if SDK outputs it. | Format mismatch broke comparison |
| 7 | **Bandpower is scale-invariant.** Relative power (ratio) is identical for raw counts and scaled µV. | Offline DSP validation |

---

## 5. Anti-Patterns — NEVER Do This

These are mistakes that have been made, fixed, and must never be repeated.

### BLE
- **NEVER** call `startNotifications()` before `addEventListener('characteristicvaluechanged', ...)`
- **NEVER** use `requestDevice()` for multi-device discovery
- **NEVER** reconnect immediately after disconnect (always wait 3s)
- **NEVER** assume a device will "just work" on a new adapter without pairing mode

### ESP32 Firmware
- **NEVER** use global variables for per-connection state in multi-device firmware
- **NEVER** call `fflush(stdout)` in the packet emission hot path
- **NEVER** enable 2M PHY or DLE for Headband Pro
- **NEVER** use blocking `vTaskDelay` for per-device state transitions
- **NEVER** auto-start streaming before `services-ready` + MTU exchange confirmed

### Bridge / Node.js
- **NEVER** use `writeFile` per event for high-frequency logging
- **NEVER** push LSL samples one-by-one across a Python subprocess boundary
- **NEVER** leave Python subprocess stdout/stderr undrained
- **NEVER** set `DTR=true` on ESP32 auto-reset boards
- **NEVER** call `JSON.parse` on unguarded serial data

### SDK
- **NEVER** use `ctypes` on `CapsuleClient.dll`
- **NEVER** assume SDK returns µV without empirical validation
- **NEVER** use SDK on a device that was bonded by CLI/ESP32 without clean re-pairing

### LSL / Windows
- **NEVER** spawn two `pylsl` processes from the same Python parent
- **NEVER** rely solely on `resolve_byprop("name", ...)` on Windows
- **NEVER** do parallel `resolve_byprop` calls — sequential only

### Data / Validation
- **NEVER** use time-interval heuristics for packet loss on jittery transports
- **NEVER** trust vendor documentation for binary wire format without byte-level verification
- **NEVER** change scaling without updating ALL consumers (bridge, jsonl-to-csv, docs)

---

## 6. Validation Gates — Before Merge

Before merging any change to BLE, ESP32, bridge, or DSP code, verify:

```markdown
□ `npm run lint` passes (strict TypeScript, no `any`)
□ `npm run format:fix` applied
□ TypeScript compiles: `tsc --noEmit`
□ ESP32 firmware: clean build (`idf.py fullclean && idf.py build`) — no warnings treated as errors
□ If changing scaling: run `compare-eeg-csv.py` against SDK reference
□ If changing BLE: test with at least 1 real device
□ If changing multi-device logic: test with 2+ devices
□ If changing LSL: verify `resolve_streams()` works across processes
□ If adding Python tool: add to validation tools table in this doc
□ Documentation updated: AGENTS.md, baseline docs, or this file
```

### 6.1 Automated Validation Commands

```powershell
# TypeScript
npm run lint
npm run format:fix
npx tsc --noEmit

# ESP32 (from apps/esp32-firmware/)
idf.py fullclean
idf.py build

# Single-device sanity check
python apps/cli/src/tools/validation/validate-esp32-lsl.py --duration 30

# Compare against SDK reference
python apps/cli/src/tools/validation/compare-eeg-csv.py sdk.csv esp32.csv

# Offline DSP check
python apps/dsp-engine/tests/offline-bandpower.py recording.csv --duration 60
```

---

## 7. Quick Reference

### 7.1 Device Inventory

| Label | MAC | Serial | Color | Notes |
|-------|-----|--------|-------|-------|
| 1 | `c3:d3:02:0e:6a:a8` | 820976 | white | — |
| 2 | `fc:e3:27:df:34:61` | 822058 | new | Little-endian confirmed |
| 3 | `c1:ce:e2:e5:3b:a8` | 822204 | onboarded | — |
| 4 | `c0:33:3e:e4:e5:1c` | 821654 | — | Baseline reference |
| 5 | `c1:b9:9b:4e:88:70` | 822222 | — | — |
| 6 | `d3:78:f1:2d:93:bd` | 822273 | — | — |
| 7 | `d3:a1:df:fd:ec:98` | 822096 | — | — |

### 7.2 LED States

| LED State | Visual | Meaning | Agent Action |
|-----------|--------|---------|-------------|
| **OFF** | Not lit | Powered off / discharged | Power on (2s) or charge |
| **Slow blink** | Green ~1/sec | ON, advertising BLE | Can connect if bonded |
| **Fast blink** | Green ~4/sec | **PAIRING MODE** | Required for first pair / cross-platform switch |
| **Solid** | Green continuous | **EEG STREAMING** | Normal operation |
| **Charging red** | Red blink ~1/2 sec | Charging | Wait |
| **Charge complete** | Red solid | Battery full | Ready |
| **Low battery** | Red rapid blink | Battery critical | Charge immediately |

### 7.3 BLE States vs Physical States

```
[OFF] --short press 2s--> [ON/advertising] --connect--> [connected]
                                                    |
                                                    v
                                              [EEG streaming] <-- 0x03 START_SIGNAL
                                                    |
                                              [disconnect] --> [ON/advertising]
```

### 7.4 Scaling Reference

| Pipeline | Formula | Factor | Unit | Status |
|----------|---------|--------|------|--------|
| Theoretical | `raw × (2.4/8388607) × (1e6/16)` | 0.01788 | µV | ❌ Incorrect (7000× too large) |
| Empirical (current) | `raw × 2.53e-6` | 2.53e-6 | SDK units | ✅ Matches SDK |
| SDK | Unknown | — | Unknown | Reference |
| Bandpower | Relative power | N/A | Ratio (0–1) | ✅ Scale-invariant |

### 7.5 Connection Parameters

| Parameter | Target | If Peripheral Overrides |
|-----------|--------|------------------------|
| Interval | 15 ms (`itvl=12`) | Re-request up to 3 times |
| Latency | 0 | — |
| Timeout | 500 ms | — |
| PHY | 1M only | Do NOT enable 2M |
| MTU | 185 bytes | Accept `rc=2` (EALREADY) |

### 7.6 Key Commands

```bash
# Check all devices
python apps/cli/src/tools/hotswap/hotswap.py status

# Full pairing cycle
python apps/cli/src/tools/hotswap/hotswap.py pair --device <MAC> --adapter <ADAPTER>

# Cross-platform switch
python apps/cli/src/tools/hotswap/hotswap.py switch --device <MAC> --adapter <ADAPTER> --owner <OWNER>

# COM port guard
pwsh -NoProfile -File scripts/com-port-guard.ps1 -Port COM4 -ControlPort 18777

# Start ESP32 bridge with relay
python apps/esp32-bridge/scripts/serial-relay.py COM4 5555
ESP32_SERIAL_PATH=tcp:127.0.0.1:5555 npx tsx apps/esp32-bridge/src/index.ts

# Capture LSL streams
python apps/cli/src/tools/validation/capture-lsl-streams.py --duration 300

# SDK recording
python apps/cli/src/tools/validation/sdk-eeg-recorder.py --serial 821654 --duration 300 --out sdk.csv

# Offline DSP
python apps/dsp-engine/tests/offline-bandpower.py recording.csv --duration 60

# Compare
python apps/cli/src/tools/validation/compare-eeg-csv.py sdk.csv esp32.csv
```

### 7.7 File Output Rules

| Data Type | Path | Format |
|-----------|------|--------|
| EEG CSV | `var/data/session_<timestamp>/eeg_<device_id>.csv` | Wide |
| Logs | `var/logs/session_<timestamp>.jsonl` | JSONL |
| Temp | `var/temp/` | Auto-cleaned |
| Validation | `var/validation/` | CSV + reports |
| BLE captures | `var/captures/` | ETL / CSV |

**NEVER write to:** root directory, `src/`, `node_modules/`

---

## 8. Open Blockers

These are known issues with no complete fix yet. Check before starting related work.

| Blocker | Severity | Status | Workaround |
|---------|----------|--------|------------|
| 3-device sustained rate < 250 Hz | P0 | Retry logic helps; peripheral re-overrides later | Accept 95–125 Hz for now |
| MTU exchange `rc=2` on subset of headbands | P1 | Whitelisted; limits payload | Only affects some devices |
| Device 6 connects intermittently | P1 | Under investigation | Retry connection |
| PPG LED activation via CLI | P2 | SDK-only; ETW analysis deferred | Use SDK for PPG |
| SDK `DeviceInfoList` ctypes crash | P2 | Use pythonnet instead | Avoid list iteration |
| `serialport` v13 zero-bytes on Windows + ESP32-C5 | P2 | Python relay active | Use TCP relay |
| BLE seamless handover (autonomous failover) | P2 | Hardware one-bond limit | Multiple ESP32 redundancy |
| SDK scaling unit unknown | P2 | Empirical factor works | Document uncertainty |

---

## 9. History & Evidence

This document is derived from:
- `docs/research/esp32-sdk-cli-baseline-2026-04-29.md` — single-device three-way validation
- `docs/research/esp32-sdk-cli-baseline-2026-05-02.md` — 3-person multi-device + scaling fix
- `docs/ops/esp-flash-and-debug-protocol.md` — flash/debug procedures
- `docs/ops/esp32-test-checklist.md` — acceptance gates
- `var/validation/VALIDATION_REPORT_3PERSON.md` — multi-device metrics
- Git commits: `ae3aab3`, `856c8cb`, `2bbdb15`, `a9d8b41`, `b81447c`, `f8557d0`, `72ad5e8`, `70ee75e`, `54d8543`

*Last updated: 2026-05-02*
