# Agent Handoff — ESP32 Multi-Device Pipeline

**Date:** 2026-04-30  
**Author:** Agent (P0.2 + P1.3 implementation + 3-device validation)  
**Status:** Binary protocol working. 3-device connects. **Sample rate bottleneck identified.**

---

## TL;DR for Next Agent

1. **3-device connects** simultaneously ✅  
2. **Sample rate drops to ~95–125 Hz** per device (target: 250 Hz) 🔴  
3. **Root cause:** BLE connection interval too high for 3 simultaneous connections  
4. **Fix:** Reduce `conn_itvl` in firmware (`ble_gap_update_params`) → target 7.5–15 ms  
5. **All code committed:** `8b711ea` — feat(ble): P0.2 + P1.3 + binary protocol + auto-discovery

---

## What Was Done Today

### Firmware (`apps/esp32-firmware/main/app_main.c`)

| Change | Status | Details |
|--------|--------|---------|
| P0.2 Remove `fflush(stdout)` | ✅ | `setvbuf(stdout, NULL, _IOLBF, 0)` + no fflush in `emit_serial_json()` |
| P1.3 Binary protocol | ✅ | `emit_stream_packet_binary()`: 112 bytes, magic `0xAA`, XOR checksum |
| `CMD_CONFIG_BINARY` | ✅ | Toggles `binary_stream_enabled` via `payload.enabled` |
| Fix: `config.binary` parsing | ✅ | Firmware now reads `payload.enabled` (not top-level `enabled`) |

### Bridge (`apps/esp32-bridge/`)

| Change | Status | Details |
|--------|--------|---------|
| Binary parser | ✅ | Buffer-based `SerialTransport` with mixed JSONL + binary support |
| Auto-enable binary | ✅ | Sends `config.binary` after `waitForBridgeReady` (race fix) |
| Checksum validation | ✅ | XOR of bytes 0–110 vs byte 111 |
| Version bump | ✅ | `0.1.0` → `0.2.0` |

### Device Registry

- **6 devices registered** (labels 1–6)
- New auto-discovery script: `scripts/scan-and-register-devices.py`
- Decodes serial from BLE advertisement manufacturer data (Company ID 65535)

| Label | MAC | Serial |
|-------|-----|--------|
| 1 | `c3:d3:02:0e:6a:a8` | 820976 |
| 2 | `fc:e3:27:df:34:61` | 822058 |
| 3 | `c1:ce:e2:e5:3b:a8` | 822204 |
| 4 | `c0:33:3e:e4:e5:1c` | 821654 |
| 5 | `c1:b9:9b:4e:88:70` | 822222 |
| 6 | `d3:78:f1:2d:93:bd` | 822273 |

### Documentation

- `docs/protocols/ble-device-discovery.md` — advertisement serial decode protocol
- `AGENTS.md` — updated with device table + BLE serial decode section
- `.kimi/ASPP.md` — Agent Self-Preservation Protocol v1

---

## Test Results

### 1-Device Smoke Test (JSONL)

- Device: label 4 (`c0:33:3e:e4:e5:1c`)
- Duration: 15s
- **Effective rate: 250.2 Hz** ✅
- 0 disconnects ✅
- Verdict: **PASS**

### 2-Device Validation (JSONL, label 4 + label 5)

- Duration: ~80s
- Devices connected: 2 ✅
- **Effective rate: ~156 Hz** (below 250 Hz target) ⚠️
- 1 reconnect (rc=534) ⚠️
- Verdict: **PARTIAL** — connects but rate unstable

### 3-Device Extended Test (Binary, labels 4+5+6)

- Duration: 286.3s (~5 min)
- Devices connected: **3 / 3** ✅
- Stream packets: **11,922 total**

**Per-device breakdown:**

| Label | MAC | Packets | pkt/sec | Equiv. Hz | Status |
|-------|-----|---------|---------|-----------|--------|
| 4 | `c0:33:3e:e4:e5:1c` | 4,478 | 15.6 | **125 Hz** | 🔴 Low |
| 5 | `c1:b9:9b:4e:88:70` | 4,036 | 14.1 | **113 Hz** | 🔴 Low |
| 6 | `d3:78:f1:2d:93:bd` | 3,408 | 11.9 | **95 Hz** | 🔴 Low |
| Target | — | — | ~30 | **250 Hz** | — |

**Alerts (17 total):**
- `CONNECT_DEFERRED`: 7
- `CONNECT_ATTEMPT_ADDR_TYPE`: 4
- `DISCONNECT_REASON`: 3 (3 reconnects)
- `MTU_EXCHANGE_START_FAILED`: 3

**Verdict: FAIL on rate** — connects reliably, but cannot sustain 250 Hz per device.

---

## Root Cause Analysis

### Hypothesis: BLE Connection Interval Too High

With 3 simultaneous connections, NimBLE must time-share the radio. If connection interval is ~50 ms (default), each device gets ~20 connection events/sec. At 250 Hz with 8 samples/packet = ~30 packets/sec needed, but only ~20 slots available → **rate capped at ~160 Hz**.

With 3 devices competing, rate drops further to **~95–125 Hz** (observed).

### Evidence

- `diag.state` with `conn-updated` observed 6 times during session
- No `conn-updated` params logged (firmware only logs event, not numeric values)
- MTU exchange failed 3× (`rc=2`) — prevents larger payloads per connection event

### What Needs Changing

In `apps/esp32-firmware/main/app_main.c`, after `BLE_GAP_EVENT_CONNECT`, call:

```c
struct ble_gap_upd_params params = {
    .itvl_min = 6,   // 7.5 ms (6 * 1.25ms)
    .itvl_max = 12,  // 15 ms
    .latency = 0,
    .supervision_timeout = 100, // 1 second
    .min_ce_len = 0,
    .max_ce_len = 0,
};
ble_gap_update_params(event->connect.conn_handle, &params);
```

**Risk:** Lower interval = higher power consumption, but acceptable for lab use.

---

## How to Reproduce

### Start 3-device stream

```powershell
# 1. Ensure devices are in pairing mode (fast green blink)
# 2. Start bridge
.\scripts\esp32-bridge-start.ps1 `
  -Port COM4 `
  -TargetMacs "c0:33:3e:e4:e5:1c,c1:b9:9b:4e:88:70,d3:78:f1:2d:93:bd" `
  -ControlPort 18777

# 3. Wait 15s for all 3 to connect
# 4. Check health
Invoke-RestMethod http://127.0.0.1:18777/health

# 5. Validate one LSL stream
python apps\cli\src\tools\validation\validate-esp32-lsl.py --duration 30

# 6. Stop
.\scripts\esp32-bridge-stop.ps1 -ControlPort 18777
```

### Analyze runtime.jsonl

```powershell
$latest = (Get-ChildItem var\logs\esp32-bridge | Sort-Object LastWriteTime -Descending)[0]
# Count packets per device
Get-Content "$latest\runtime.jsonl" |
  Where-Object { $_ -match 'stream.packet' } |
  ForEach-Object { ($_ | Select-String '"deviceMac":"([^"]+)"').Matches[0].Groups[1].Value } |
  Group-Object
```

---

## Known Issues

| Issue | Severity | Notes |
|-------|----------|-------|
| 3-device rate ~95–125 Hz | 🔴 **P0** | Fix: reduce conn interval |
| MTU exchange fails (`rc=2`) | 🟡 **P1** | May limit payload per event |
| `bridge.ready` race on boot | 🟡 **P1** | Fixed in bridge (auto `config.binary`), but `bridge.ready` still lost if ESP boots before serial open |
| Gateway WS errors | 🟢 **Info** | Expected — no gateway running on 8081 |
| Windows BLE sound notifications | 🟢 **Info** | Windows stack detects bonded devices; harmless |

---

## Recommended Next Steps

1. **P0: Fix connection interval** → rebuild firmware → flash → re-test 3-device
2. **P1: Debug MTU exchange** → why `ble_gattc_exchange_mtu rc=2`? (already connected?)
3. **P2: Log conn params** → add `itvl`, `latency`, `timeout` to `diag.state` on `conn-updated`
4. **P2: Validate 2-device @ 250 Hz** → after P0 fix, confirm 2-device hits target
5. **P2: Validate 3-device @ 250 Hz** → final acceptance gate

---

## Artifacts & Logs

| Artifact | Path |
|----------|------|
| Latest 3-device runtime | `var/logs/esp32-bridge/run_2026-04-30T15-43-53-888Z/runtime.jsonl` (4.6 MB) |
| Latest 3-device summary | `var/logs/esp32-bridge/run_2026-04-30T15-43-53-888Z/summary.md` |
| Binary protocol doc | `docs/protocols/ble-device-discovery.md` |
| Auto-register script | `scripts/scan-and-register-devices.py` |
| Commit | `8b711ea` |

---

## Environment Reference

- **ESP-IDF:** v5.5 @ `C:\esp\v5.5\esp-idf`
- **Target:** ESP32-C5 on COM4, baud 921600
- **Capsule SDK:** v2.0.40
- **Node:** tsx for bridge dev mode
- **Activate IDF:** `.\scripts\esp-idf-env.ps1`

---

*Handoff complete. Next agent: focus on BLE connection interval optimization to unlock 250 Hz × 3 devices.*
