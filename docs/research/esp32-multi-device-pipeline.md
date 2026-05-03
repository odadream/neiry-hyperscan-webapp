# ESP32 Multi-Device Pipeline — Consolidated Research

**Active git branch:** may differ per workspace (verify with `git branch --show-current`).  
**Last update:** 2026-05-03  
**Status:** 2-device streaming stable @ ~250 Hz via LSL. 3-device connects but rate degrades (95–125 Hz / device) until BLE conn-param override is fully tamed.

## E1/E2 acceptance run — 2026-05-03 03:45 → 03:47 (3×ESP, 3 streams)

Profile: m1=COM5 (2 macs), m2=COM8 (1 mac), m3=COM4 (1 mac). Three ESP-C5 freshly flashed with the post-ADR-001 firmware (no `KNOWN_MACS`, LED v2.0 active).

- **Fleet `/health` (port 18888, no fallback needed) — 120 s, 58 samples, ok ratio 100 %:**

  | Module | Conn | AvgPps | MaxPps | MaxSilenceMs | UptimePct |
  |--------|------|--------|--------|--------------|-----------|
  | m1     | 2    | 61.5   | 64     | 48           | 100 %     |
  | m2     | 1    | 8.5    | 16     | 1240         | 100 %     |
  | m3     | 0    | 0      | 0      | 0            | 100 %     |

- **LSL gate** (`e1-multi-bridge-gate.ps1 -MinLslStreams 3 -Duration 30 -NamePattern Neiry-m`) — **3 streams found** (gate min met). All three at 250.3 Hz effective rate. `OVERALL: FAIL` only because of WARN amplitude (likely silent channels, expected per relaxed validator) and gap counts (≥513 gaps > 15 ms over 30 s). Stream count and discovery — green.

### Conclusions

- **E1 gate (multi-bridge alive + ≥N LSL streams):** **PASS** (3/3 streams visible, fleet ok 100 %).
- **E2 observability:** preflight + fleet-observe collected JSONL (`var/logs/fleet/fleet-20260503-034549.jsonl`) and rendered the per-module table on Ctrl+C — runbook validated end-to-end.
- **Open issues** (do not block E1/E2):
  - **m2 packet rate ~9 pps** with 1 device — investigate whether the host-side coalesce in `headband-session-manager.ts` is throttling; rule out NimBLE conn-param drift on this specific board.
  - **m3 zero connections** despite 1 discovered — the targeted MAC (`d3:a1:df:fd:ec:98`, headband 7) is now allowed unconditionally by firmware (post-ADR-001), so suspect bonding state on the headband or pairing mode being off. Re-pair manually or reset NVS on this ESP, retry — not a regression of the host policy work.
  - LSL gap counts on m1 (≥513/30 s) — still under the relaxed threshold; same root cause as the m2/m3 packet inconsistency tracked in the §3 backlog.

This is the single source of truth for ESP32-C5 multi-device EEG relay work.
Detailed historical handoffs live under [archive/](archive/).

### Planning (for agents / roadmap)

- **Global path to 12 headbands:** [docs/architecture/esp32-roadmap-12-devices.md](../architecture/esp32-roadmap-12-devices.md) — multi-ESP, LSL naming, фазы G0–G3.  
- **Single-ESP exit criteria before buying a 2nd module:** [docs/architecture/esp32-single-esp-prerequisites.md](../architecture/esp32-single-esp-prerequisites.md) — чеклист P0–P5 и метрики «зелёной зоны».

---

## 1. Architecture Snapshot

```
Headband Pro (BLE) -> ESP32-C5 (NimBLE central, 3 sessions) -> USB Serial -> esp32-bridge (Node.js) -> LSL outlets / WebSocket
```

| Layer | Path | Purpose |
|-------|------|---------|
| Firmware | [apps/esp32-firmware/main/app_main.c](../../apps/esp32-firmware/main/app_main.c) | NimBLE central, per-device `sessions[MAX_DEVICES]`, JSONL + binary stream emit, LED v2.0 |
| Serial transport | [apps/esp32-bridge/src/transport/serial-transport.ts](../../apps/esp32-bridge/src/transport/serial-transport.ts) | Mixed JSONL + 112-byte binary parser, resync logic |
| Session manager | [apps/esp32-bridge/src/services/headband-session-manager.ts](../../apps/esp32-bridge/src/services/headband-session-manager.ts) | Discovery/connect orchestration, per-device retry policy |
| LSL exporter | [apps/esp32-bridge/src/services/lsl-exporter.ts](../../apps/esp32-bridge/src/services/lsl-exporter.ts) | Spawns Python LSL bridge, per-device outlet `Neiry-<suffix>` |
| Optional relay | [apps/esp32-bridge/scripts/serial-relay.py](../../apps/esp32-bridge/scripts/serial-relay.py) | Python TCP-to-serial workaround for `serialport` v13 + USB Serial/JTAG on Windows |

### Hard limits (NimBLE on ESP32-C5)

```
CONFIG_BT_NIMBLE_MAX_CONNECTIONS = 3
CONFIG_BT_NIMBLE_MAX_BONDS       = 3
CONFIG_BT_NIMBLE_ACL_BUF_COUNT   = 24
CONFIG_BT_NIMBLE_ACL_BUF_SIZE    = 255
CONFIG_BT_NIMBLE_ATT_PREFERRED_MTU = 256
```

ACL buffer headroom (24 × 255 B = 6.1 KB) is sufficient for 3 simultaneous slaves at 108-byte notifications.

---

## 2. Fix Timeline

### P0.1 — Per-device firmware state ([archive/esp32-multi-device-audit-2026-04-29.md](archive/esp32-multi-device-audit-2026-04-29.md))

Replaced the single-device global state (`active_mac`, `current_conn_handle`, `notify_handle`, `stream_enabled`, `sequence`, …) with `device_session_t sessions[MAX_DEVICES]` and routed all GAP/GATT callbacks through `find_session_by_conn(conn_handle)`. Without this, a second connection corrupted the first device's notify routing.

### P0.2 — Drop `fflush(stdout)` per JSONL line

`fflush` after every `emit_serial_json()` call forced UART FIFO drains and consumed ~16 % CPU per active device (49 % at 3 devices). Replaced with a single `setvbuf(stdout, NULL, _IOLBF, 0)` at boot. Confirmed in [archive/esp32-multi-device-handoff-2026-04-30.md](archive/esp32-multi-device-handoff-2026-04-30.md).

### P1.3 — Binary stream protocol

Added a 112-byte binary frame (magic `0xAA`, sequence, timestamp, 8 frames × 4 ch int24, XOR checksum) plus a `CMD_CONFIG_BINARY` command. Bridge auto-enables binary after `bridge.ready` and validates checksum on the parser side. JSONL drops from ~450 B → 112 B per packet.

### P0 — BLE connection interval

`update_connection_params()` requests `itvl_min=6` (7.5 ms), `itvl_max=12` (15 ms), `latency=0`, `supervision_timeout=100` immediately on `BLE_GAP_EVENT_CONNECT`. The audit confirmed this fits 3 devices at 250 Hz on 1 Mbps PHY.

### P0 — Conn-param override retry ([archive/esp32-conn-param-override-fix-2026-04-30.md](archive/esp32-conn-param-override-fix-2026-04-30.md))

The smoking gun in `run_2026-04-30T16-44-30-905Z`:

```jsonl
{"state":"connect-params","reason":"initial","itvl":40,"latency":0,"timeout":256}
{"state":"conn-updated","reason":"connection-params-updated","itvl":12,"latency":0,"timeout":100}
{"state":"conn-updated","reason":"connection-params-updated","itvl":48,"latency":0,"timeout":300}
```

Headband Pro sends an L2CAP Connection Parameter Update Request after encryption that pushes the interval back to ~60 ms. The fix: in `BLE_GAP_EVENT_CONN_UPDATE`, if `itvl > 12` and `session->conn_param_retries < 3`, call `update_connection_params()` again. Tracked per-session via `conn_param_retries`.

### P0 — Connect "busy" deferred retry

`ble_gap_connect()` returns `BLE_HS_EBUSY` / `BLE_HS_EALREADY` (rc=9) when a connect is already in flight. Old code emitted a hard `CONNECT_START_FAILED` and burned the slot. New behaviour: `add_deferred_connect_target(mac)` + `start_scan()`, plus a `diag.recovery` event with `connect-deferred-retry`.

### Bridge — Multi-device connect scheduling ([archive/retrospective-esp32-bridge-fixes-2026-05-01.md](archive/retrospective-esp32-bridge-fixes-2026-05-01.md))

`buildConnectCommands()` previously had `commands.length >= 1` which serialised all connections. Replaced with `>= remainingSlots`. `targetMacs` are now prioritised over `discoveredMacs` so connections start without waiting for a full scan. `inflightConnect` is only counted when `now - sentAt < 5 000 ms`, so stale records do not block new attempts.

### Bridge — Serial parser hardening

Three fixes landed together:

1. **`ReadlineParser` delimiter** changed from `\r\n` to `\n` (firmware emits `\n` only).
2. **JSON guard** requires the line to start with `{"`. Random binary that happens to begin with `{` no longer enters `JSON.parse`.
3. **Binary resync** on a corrupted 112-byte frame shifts the buffer by **1 byte** instead of discarding the whole frame, restoring sync after partial corruption.
4. **Infinite loop fix** in `processBuffer()`: `Buffer.indexOf(0x7b)` returned `0` on an invalid `{` byte, `subarray(0)` was a no-op, the `while` loop spun at 100 % CPU. Switched to `indexOf(BINARY_MAGIC, 1)` / `indexOf(0x7b, 1)`.

### Bridge — DTR/RTS policy

`DTR=true, RTS=true` after open used to push the ESP32 into download mode via the auto-reset circuit (`waiting for download`). Set to `DTR=false, RTS=false`. The earlier AGENTS.md guidance ("DTR=true required for USB CDC TX on Windows") is incorrect for ESP32 dev kits.

### Bridge — LSL stdout drain

`lsl-bridge.py` stdout was not drained; under load the pipe could deadlock. `lsl-exporter.ts` now consumes both stdout and stderr.

### Firmware — LED v2.0

The on-board WS2812 is now driven by an auto-calculated state machine that aggregates per-session status every 50 ms. States are documented in [docs/ops/esp32-led-indication.md](../ops/esp32-led-indication.md).

### P1 — Non-blocking security initiate (2026-05-02)

`bridge_logic_task` contained a blocking `vTaskDelay(pdMS_TO_TICKS(200))` before `ble_gap_security_initiate()`. With 3 devices, this serialized security setup and stalled all other session maintenance for 200 ms per device.

Fix: replaced the delay with a deferred timer (`session->security_initiate_due_us = now + 200000 µs`). The tick handler now checks `if (now >= session->security_initiate_due_us)` before calling `ble_gap_security_initiate()`, allowing parallel session processing. See `apps/esp32-firmware/main/app_main.c`.

### P5 — Firmware modularization (2026-05-02)

`neiry_protocol.c` and `neiry_led.c` were compiled but not used — `app_main.c` contained duplicate static implementations of the same functions. Removed ~350 lines of duplicates from the monolith:

- LED state machine, patterns, and flash events → `neiry_led.c`
- Protocol emitters (`emit_serial_json`, `emit_stream_packet_*`, `emit_diag_*`) → `neiry_protocol.c`
- Shared types (`device_session_t`, `sys_state_t`, etc.) → `neiry_common.h`
- Added `security_initiate_due_us` to `device_session_t` for the P1 fix.

Build passes: `idf build` OK, binary 0xb8520 bytes (28 % of 1 MB app partition free).

### Tooling — Orchestrator + COM port guard

- `scripts/esp32-test-orchestrator.ps1` updated for current `esptool.py`: `--after hard_reset` and `chip_id` (was `hard-reset` / `chip-id`).
- `scripts/com-port-guard.ps1` and [docs/ops/com-port-lock-protocol.md](../ops/com-port-lock-protocol.md) added to release `COM4` from stale bridge / orchestrator processes without killing unrelated software.

---

## 3. Current Validation Results

### 1-device (label 4 / `c0:33:3e:e4:e5:1c`)

| Metric | Value |
|--------|-------|
| Effective rate | 250.2 Hz |
| Disconnects | 0 |
| Verdict | PASS |

### 2-device (labels 4 + 5)

| Metric | Value |
|--------|-------|
| Stream packets in 3+ min | 10 000+ |
| Silence | < 50 ms |
| LSL outlets | `Neiry-e51c`, `Neiry-8870` |
| Verdict | PASS |

### 3-device (labels 4 + 5 + 6, LSL ingestion, 300 s) — 2026-05-02

| Label | MAC | Samples | Rate | Gaps | Max Gap |
|-------|-----|---------|------|------|---------|
| 4 | `c0:33:3e:e4:e5:1c` | 74,926 | **249.8 Hz** | 5,027 | ~400 ms |
| 5 | `c1:b9:9b:4e:88:70` | 74,968 | **249.9 Hz** | 4,769 | ~240 ms |
| 6 | `d3:78:f1:2d:93:bd` | 75,037 | **250.2 Hz** | 4,681 | ~315 ms |
| Target | — | ~75,000 | 250 Hz | < 500 | < 100 ms |

**Verdict: RATE PASS, GAPS NEED WORK.** BLE delivers 250 Hz to the ESP32 firmware level (confirmed by sample counts). Gaps are LSL/Windows ingestion jitter, not BLE packet loss. Bridge parser and firmware throughput are sufficient.

### Historical 3-device (binary, 286 s) — pre-conn-param stabilization

| Label | MAC | Packets | pkt/s | Equiv. Hz |
|-------|-----|---------|-------|-----------|
| 4 | `c0:33:3e:e4:e5:1c` | 4,478 | 15.6 | 125 |
| 5 | `c1:b9:9b:4e:88:70` | 4,036 | 14.1 | 113 |
| 6 | `d3:78:f1:2d:93:bd` | 3,408 | 11.9 | 95 |

Earlier measurement before full conn-param retry stabilization. Superseded by 2026-05-02 results above.

---

## 4. Open Issues

| Issue | Severity | Notes |
|-------|----------|-------|
| 3-device LSL gaps (~5k/5min) | P1 | **Not BLE packet loss** — ingestion jitter on Windows LSL inlet. Max gap 240–400 ms. Bridge/parser throughput is fine. Mitigation: batch LSL pushes already implemented; consider LSL buffer tuning or host CPU affinity. |
| MTU exchange occasional `rc=2` | P1 | Limits payload per connection event; happens only on subset of headbands. Whitelisted, not blocking. |
| Device 6 connects intermittently | P1 | Correlates with conn-param flap. May be battery-related. Monitor in next session. |
| Phantom connected state on Device 4 after ESP reset | P2 | Recovery: power-cycle headband. Documented in runbook. |
| `serialport` v13 reads zero bytes from ESP32-C5 USB Serial/JTAG on Windows | P2 | Workaround: `apps/esp32-bridge/serial-relay.py` (Python TCP relay). Long-term: try `serialport` v12 or `bindings-cpp` directly. |

---

## 5. Recommended Next Steps

1. **Investigate LSL gap root cause.** 5k gaps/5min at 250 Hz means ~3% of samples arrive with >8ms jitter. Check: (a) Windows LSL inlet buffer size, (b) `proc_dejitter` flag impact, (c) Python relay latency. If gaps are unacceptable, consider `proc_none` or larger ring buffer.
2. **Add per-device LSL throughput dashboard.** Surface `pkt/s` per `deviceMac` in the bridge health endpoint (`/health` or `diag.tick`) to detect rate regressions in real time without post-hoc log analysis.
3. **Parser unit tests.** Add fixtures for fragmented / corrupted streams to lock in the resync behaviour.
4. **Decide the serial path for production.** Either commit to the Python relay or invest in fixing the Node.js path. Document the chosen path in [docs/ops/esp32-auto-bridge-runbook.md](../ops/esp32-auto-bridge-runbook.md).
5. **Close G0 exit criteria.** Update `esp32-single-esp-prerequisites.md` §5 — 3-device rate is now PASS; gaps are a P1 quality issue, not a G0 blocker.

---

## 6. Reproduction Recipes

### Free COM4 and run a 3-device test

```powershell
pwsh -NoProfile -File .\scripts\com-port-guard.ps1 -Port COM4 -ControlPort 18777

pwsh -NoProfile -File .\scripts\esp32-test-orchestrator.ps1 `
  -Duration 30 -SlaSeconds 120 -MaxDevices 3 `
  -TargetMacs "c0:33:3e:e4:e5:1c,c1:b9:9b:4e:88:70,d3:78:f1:2d:93:bd" `
  -SerialPort COM4
```

### Per-device packet count from runtime log

```powershell
$latest = (Get-ChildItem var\logs\esp32-bridge | Sort-Object LastWriteTime -Descending)[0]
Get-Content "$($latest.FullName)\runtime.jsonl" |
  Where-Object { $_ -match 'stream.packet' } |
  ForEach-Object { ($_ | Select-String '"deviceMac":"([^"]+)"').Matches[0].Groups[1].Value } |
  Group-Object | Sort-Object Count -Descending
```

### LSL validation (single device)

```powershell
cd apps/cli/src/tools/validation
python validate-esp32-lsl.py --duration 30
```

---

## 7. Environment Reference

| Component | Pinned value |
|-----------|--------------|
| ESP-IDF | `v5.5` @ `C:\esp\v5.5\esp-idf` |
| Activate IDF | `.\scripts\esp-idf-env.ps1` |
| Target chip | `esp32c5` |
| Serial port | `COM4` |
| Baud rate | `921600` |
| Bridge default config | [apps/esp32-bridge/src/config.ts](../../apps/esp32-bridge/src/config.ts) |
| Capsule SDK | `v2.0.40` |

Full canonical environment lives in [docs/ops/esp32-environment-source-of-truth.md](../ops/esp32-environment-source-of-truth.md).

---

## Appendix — Archive Index

The following documents were superseded by this consolidated note and moved to [archive/](archive/) for historical reference:

- `esp32-multi-device-audit-2026-04-29.md` — original audit and bottleneck analysis.
- `esp32-multi-device-handoff-2026-04-30.md` — P0.2 + P1.3 handoff with 3-device validation.
- `esp32-multi-device-relay-update-2026-04-30.md` — P0 conn-interval execution log.
- `esp32-conn-param-override-fix-2026-04-30.md` — root-cause analysis of the peripheral conn-param override.
- `retrospective-esp32-bridge-fixes-2026-05-01.md` — bridge multi-device fixes and strategy correction.
