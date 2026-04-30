# Agent Handoff — BLE Connection Parameter Override Fix

**Date:** 2026-04-30 (evening session)
**Author:** Agent (diagnostic + retry implementation)
**Status:** Root cause identified. Retry logic flashed. **Pending smoke test validation.**

---

## TL;DR for Next Agent

1. **Root cause found:** Headband Pro peripheral overrides BLE connection interval to 60ms after encryption, undoing our 7.5–15ms request.
2. **Fix flashed:** Firmware now detects override (`itvl > 12`) and re-sends `ble_gap_update_params` up to 3 times.
3. **Bridge hardened:** Binary parser resync + JSON guard improvements committed.
4. **Test needed:** Put headband in pairing mode, start bridge on port **18778** (18777 zombie), run `validate-esp32-lsl.py`.

---

## Root Cause Analysis (CONFIRMED)

### The Smoking Gun

From runtime log `run_2026-04-30T16-44-30-905Z`:

```jsonl
{"type":"diag.state","ts":"...","payload":{"state":"connect-params","reason":"initial","itvl":40,"latency":0,"timeout":256}}
{"type":"diag.state","ts":"...","payload":{"state":"conn-updated","reason":"connection-params-updated","itvl":12,"latency":0,"timeout":100}}
{"type":"diag.state","ts":"...","payload":{"state":"conn-updated","reason":"connection-params-updated","itvl":48,"latency":0,"timeout":300}}
```

**Timeline:**
1. `GAP_EVENT_CONNECT` -> default interval = 50ms (`itvl=40`)
2. Our `ble_gap_update_params` -> interval drops to 15ms (`itvl=12`) ✅
3. **Headband sends L2CAP Connection Parameter Update Request** -> interval jumps to 60ms (`itvl=48`) ❌
4. Streaming starts at 60ms interval -> effective rate drops to ~150 Hz

**Why this kills 3-device performance:**
- At 60ms interval: ~16.7 connection events/sec per device
- Need ~30 packets/sec per device (250 Hz / 8 frames per packet)
- With 3 devices time-sharing: rate collapses to ~95–125 Hz

---

## Fix Applied

### Firmware (`apps/esp32-firmware/main/app_main.c`)

**Commit:** `0281535` — `feat(firmware): conn param diagnostics + retry on peripheral override`

#### 1. Earlier parameter request
```c
// BLE_GAP_EVENT_CONNECT handler
emit_device_connected(session->mac);
set_led_state(LED_CONNECTED, "ble-connected");
// NEW: log initial params
emit_serial_json("...connect-params...itvl...latency...timeout...");
// NEW: request low interval IMMEDIATELY (was after service discovery)
update_connection_params(session->conn_handle);
int rc = ble_gattc_disc_svc_by_uuid(...);
```

#### 2. Override detection + retry
```c
// BLE_GAP_EVENT_CONN_UPDATE handler
if (event->conn_update.status == 0) {
    // NEW: log real negotiated params
    struct ble_gap_conn_desc desc_upd;
    ble_gap_conn_find(event->conn_update.conn_handle, &desc_upd);
    emit_serial_json("...conn-updated...itvl...latency...timeout...");

    // NEW: if peripheral pushed interval back up, fight back
    session = find_session_by_conn(event->conn_update.conn_handle);
    if (session != NULL && itvl > 12 && session->conn_param_retries < 3) {
        session->conn_param_retries++;
        emit_diag_recovery("conn-params-retry", "peripheral-overrode-interval");
        update_connection_params(event->conn_update.conn_handle);
    }
}
```

#### 3. MTU noise reduction
```c
// Skip alerting on EALREADY (NimBLE auto-initiates MTU exchange upon encryption)
if (rc_mtu != 0 && rc_mtu != BLE_HS_EALREADY) {
    emit_diag_alert_rc("MTU_EXCHANGE_START_FAILED", rc_mtu, "ble_gattc_exchange_mtu");
}
```

#### 4. Connect busy handling
```c
if (rc == BLE_HS_EBUSY || rc == BLE_HS_EALREADY) {
    add_deferred_connect_target(mac);
    emit_diag_recovery("connect-deferred-retry", "gap busy");
    start_scan();
    return;
}
```

### Bridge (`apps/esp32-bridge`)

**Commit:** `85c21cf` — `fix(bridge): serial transport resync + orchestrator tuning`

- Binary parser conservative 1-byte resync on invalid checksum
- JSON guard: require `{\"` prefix
- Trim JSON, removed noisy `console.log`
- Orchestrator inflight timeout filter

---

## Test Results (BEFORE Fix)

### 1-Device Validation (label 5, `c1:b9:9b:4e:88:70`)

```powershell
python validate-esp32-lsl.py --duration 30
```

**Result:**
- Duration: 30.2s
- Effective rate: **149.8 Hz** (target: 250 Hz) ❌
- 154 gaps > 15ms (consistent with 60ms interval)
- **OVERALL: FAIL**

---

## How to Validate the Fix

### Prerequisites
- Headband powered ON or in pairing mode (fast green blink)
- COM4 free (`scripts/com-port-guard.ps1`)

### Step 1: Start Bridge

**⚠️ Use port 18778** — port 18777 is held by an unkillable zombie node process.

```powershell
cd apps/esp32-bridge
$env:ESP32_SERIAL_PATH='COM4'
$env:ESP32_TARGET_MACS='c0:33:3e:e4:e5:1c'
$env:ESP32_CONTROL_PORT='18778'
$env:ESP32_RUN_IDF_MONITOR='0'
npm run dev
```

### Step 2: Watch Logs

Look for this sequence in `var/logs/esp32-bridge/<latest>/runtime.jsonl`:

```jsonl
{"type":"diag.state","payload":{"state":"connect-params","itvl":40,...}}
{"type":"diag.state","payload":{"state":"conn-updated","itvl":12,...}}
{"type":"diag.recovery","payload":{"action":"conn-params-retry",...}}   # if peripheral overrides
{"type":"diag.state","payload":{"state":"conn-updated","itvl":12,...}}   # should return to 12
```

### Step 3: Run Validation

```powershell
cd apps/cli/src/tools/validation
python validate-esp32-lsl.py --duration 30
```

**PASS criteria:**
- Effective rate: 250 Hz ± 5 Hz
- No gaps > 40ms
- **OVERALL: PASS**

### Step 4: Scale Up

If 1-device passes:
```powershell
# 2-device
$env:ESP32_TARGET_MACS='c0:33:3e:e4:e5:1c,c1:b9:9b:4e:88:70'

# 3-device
$env:ESP32_TARGET_MACS='c0:33:3e:e4:e5:1c,c1:b9:9b:4e:88:70,d3:78:f1:2d:93:bd'
```

---

## Known Issues & Workarounds

| Issue | Workaround |
|---|---|
| Zombie node on 18777 (access denied) | Use `$env:ESP32_CONTROL_PORT='18778'` |
| `pylsl not installed` | `pip install pylsl` in the Python env used by validation script |
| Headband not discovered | Long-press ~5s for pairing mode (fast blink) |
| COM4 busy after bridge crash | Run `scripts/com-port-guard.ps1` or wait 10s for Windows port release |
| Binary checksum mismatch (old builds) | Fixed in commit `85c21cf` — ensure bridge is rebuilt (`npm run build`) |

---

## Environment Reference

- **ESP-IDF:** v5.5 @ `C:\esp\v5.5\esp-idf`
- **Target:** ESP32-C5 on COM4, baud 921600
- **Branch:** `feat/esp32-multi-device`
- **Latest commits:**
  - `717aea6` docs(research): relay update
  - `128306e` feat(ops): COM port lock protocol
  - `6f1f4a5` fix(orchestrator): esptool args
  - `85c21cf` fix(bridge): serial transport resync
  - `0281535` feat(firmware): conn param diagnostics + retry

---

*Handoff complete. Next agent: run smoke test, verify retry keeps interval at 12 (15ms), scale to 3-device.*
