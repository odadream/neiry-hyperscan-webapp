# G-C — Gateway observability (`gateway.health.v1` + JSONL run log)

Runbook for Gateway **observability** delivered in Phase C: 1 Hz `gateway.health.v1` WebSocket broadcast, persistent JSONL run log, and the compact Sidebar block in the Dashboard. Source design: [`gateway-v2-tech-design.md`](../architecture/gateway-v2-tech-design.md) §Phase C.

> **Scope.** **G-C** adds observability (`gateway.health.v1` + JSONL). **G-C.5** (same runbook § below) adds **automatic degradation** driven off the 1 Hz health tick: halved `FrameClock` rate, reduced `td.frame.v1` sync bands, and a forced tight P2 WebSocket cap, with hysteresis. The heuristic `mode` field is still an operator signal (computed vs **nominal** fps); `degradation.active` reflects applied G-C.5 state.

## What ships

| Surface | Location | Notes |
|---------|----------|-------|
| WS message | `gateway.health.v1` (P0 lane) | Same shape as JSONL line. See [WS API](../protocols/gateway-websocket-api.md#gatewayhealthv1-g-c-observability). |
| JSONL log | `var/logs/gateway/run-<iso>.jsonl` | One JSON line per `GATEWAY_HEALTH_INTERVAL_MS` tick. |
| Dashboard | `Sidebar.tsx` "Gateway Health" block | FPS / jitter, WS clients + drops, ESP32 fleet rows, mode badge. |
| Smoke | `apps/gateway/tests/smoke_gc_health.mjs` | Validates shape, count, and JSONL line count. |
| Gate | `scripts/g-c-health-gate.ps1` | Health smoke **plus** a `td.frame.v1` regression. |

## Environment

All envs are read at Gateway startup; changing them requires a Gateway restart.

| Variable | Default | Purpose |
|----------|---------|---------|
| `GATEWAY_HEALTH_INTERVAL_MS` | `1000` | Tick period for emit + log append. Floored to ≥ 100 ms. |
| `GATEWAY_HEALTH_LOG_DIR` | `var/logs/gateway` (relative to Gateway cwd) | Directory that receives `run-<iso>.jsonl`. Created if missing. |
| `GATEWAY_SKIP_HEALTH` | unset | Set to `true` / `1` to disable both the WS broadcast and the JSONL writer entirely. Used by headless gates that don't need observability. |
| `GATEWAY_AUTO_DEGRADE` | mirrors `GATEWAY_V2_FRAME_MODE` when unset | When `true` **and** frame mode **and** health reporter are active, enables **G-C.5** `GatewayDegradationController`. Set `false` to keep observability without ever changing frame rate / sync / P2 cap. |

`HealthReporter` is wired in `apps/gateway/src/index.ts` after `Unifier.start()` so the FrameClock instance already exists. On `SIGINT` / `SIGTERM` the reporter's `stop()` is awaited before the WebSocket server shuts down.

## G-C.5 — Auto-degradation (actionable health)

Implemented in `apps/gateway/src/gateway-degradation.ts` and invoked from `HealthReporter` **after** computing `p2Delta` for the interval and **before** advancing the QoS baseline counters.

| Transition | Condition |
|------------|-----------|
| **Enter degraded** | **3** consecutive health intervals where `actualFps < 0.8 × nominal` (`GATEWAY_FRAME_RATE_HZ`) **or** `p2Delta > 100`. |
| **Exit degraded** | **5** consecutive intervals where `actualFps ≥ 0.85 × current clock target` **and** `p2Delta ≤ 20`. While degraded, clock target is `max(1, floor(nominal/2))`. |

**Effects while `degradation.active === true`:**
- `FrameClock` + `FrameAssembler` tick at **half** the nominal Hz (`30 → 15`, `25 → 12`, …).
- `td.frame.v1.sync.bands` collapses to **`["theta"]`** only (smaller `pairs[].v`).
- WebSocket P2 per-client enqueue cap is forced to **48** (`P2_FIFO_MAX_GC55`), on top of G-B pressure logic.

**Disable:** `GATEWAY_AUTO_DEGRADE=false`, or `GATEWAY_SKIP_HEALTH=true` (no health tick ⇒ no controller), or run without frame mode.

**Dashboard:** amber outline badge **`degrade`** when `degradation.active` (distinct from red/green `mode` heuristic badge).

## Format (WS = JSONL line)

The WebSocket message and the JSONL line are byte-identical (same `JSON.stringify(payload)` call). Field semantics live in [`gateway-websocket-api.md` §`gateway.health.v1`](../protocols/gateway-websocket-api.md#gatewayhealthv1-g-c-observability). Highlights for operators:

- `fps.actual` is computed from FrameClock's sliding window (same source as `td.frame.v1` cadence). `fps.jitterMs` is the sample stddev of inter-tick gaps.
- `ws.maxBufferedBytes` is the worst per-socket `bufferedAmount`. The 4 MiB soft cap from G-A.5 is the hard signal; values approaching that cap are the early warning.
- `qos.p0Dropped` should normally be **0** (P0 is strict FIFO without coalescing). Non-zero means we hit the per-client backpressure cap and the system is in serious trouble.
- `qos.p1Coalesced` grows whenever a `td.frame.v1` is replaced before send (latest-only). High values are expected on slow clients and not an error.
- `devices[].lastBandpowerMs` / `lastSyncMs` are `null` until the first sample arrives. After that, they are `now - lastUpdate`. Useful for spotting silent devices.
- `espNodes[]` is empty when no ESP32 fleet control is running. When present, `silenceMs` of `-1` means the bridge has not yet observed any packet.
- `mode` is heuristic vs **nominal** `GATEWAY_FRAME_RATE_HZ` (`fps.actual < 0.8 * nominal` **or** P2 drop rate > 100/interval). It does **not** toggle degradation by itself — **G-C.5** uses the separate hysteresis table above and exposes `degradation.active`.

## Operator workflows

### Live tail of the JSONL log

```powershell
# Tail the newest run-*.jsonl
Get-ChildItem .\var\logs\gateway\run-*.jsonl |
    Sort-Object LastWriteTime -Descending |
    Select-Object -First 1 |
    Get-Content -Wait
```

### Print only the FPS / jitter pair

```powershell
Get-Content -Wait .\var\logs\gateway\run-*.jsonl |
    ForEach-Object {
        $o = $_ | ConvertFrom-Json
        '{0:HH:mm:ss}  fps={1}/{2}  jitter={3:N2}ms  mode={4}' -f `
            (Get-Date), $o.fps.actual, $o.fps.target, $o.fps.jitterMs, $o.mode
    }
```

### Disable observability for a headless run

```powershell
$env:GATEWAY_SKIP_HEALTH = 'true'
.\scripts\start-services.ps1
```

The smoke `smoke_gc_health.mjs` will fail with `received 0 < min-msgs N` in this state — that's the regression assertion.

## Smoke and gate

```powershell
# Full G-C gate (mock LSL -> DSP -> Gateway -> 2 smokes -> teardown)
pwsh -NoProfile -File .\scripts\g-c-health-gate.ps1 -Duration 8 -MinHealthMsgs 5

# Manual health smoke against an already running Gateway
node apps/gateway/tests/smoke_gc_health.mjs `
    --url ws://127.0.0.1:8081 --duration 8 --min-msgs 5 `
    --log-dir .\var\logs\gateway
```

The gate asserts both:
1. `smoke_gc_health` PASS — ≥ `MinHealthMsgs` `gateway.health.v1` over `Duration` seconds, valid shape, and ≥ `MinHealthMsgs` lines parsed from the newest JSONL file.
2. `smoke_ga_frame` PASS — `td.frame.v1` rate ≥ `MinRate` Hz, no legacy leakage. This is the regression that catches "HealthReporter starved the FrameClock".

## Troubleshooting

| Symptom | Likely cause | Fix |
|---------|--------------|-----|
| `smoke_gc_health` PASS but JSONL line count = 0 | `GATEWAY_HEALTH_LOG_DIR` not writable from Gateway cwd | Pass an absolute path via env, or check Gateway log for `[HealthReporter] failed to open log file`. |
| `mode` flips to `degraded` under no-load | Cold start: FrameClock window not yet full, `actualFps` low until ~`window / target` seconds elapse. | Re-check after warmup. The G-C gate uses a 12 s pre-roll for this reason. |
| `ws.maxBufferedBytes` keeps growing | A WS client is not reading the socket promptly. | Identify slow client (TouchDesigner with a blocking script, etc.). The 4 MiB cap from G-A.5 will eventually pause enqueue and start dropping P2 / coalescing P1. |
| `qos.p0Dropped > 0` | A client's outbound buffer is at the hard cap **and** we're trying to enqueue P0 control messages. | Disconnect the offending client; investigate why `bufferedAmount` saturates. P0 should never drop in healthy operation. |
| `espNodes` empty even though bridges are running | Fleet control HTTP not on **`127.0.0.1:18888`** (default in `apps/gateway/src/system-monitor.ts`; fallback `18889..` if URL ACL collides) or single-bridge control on `:18777` — see `SystemMonitor`. | Make sure the orchestrator is running and `GATEWAY_FLEET_CONTROL_URL` matches the actual fleet port. |
| Gateway log: `[HealthReporter] log close error: ...` | Process killed before reporter finished closing the file. | Harmless; the file is still complete (each line is `appendFile`'d before `close`). |

## What is NOT here (yet)

- **Further tuning** — thresholds (`0.8` / `0.85`, P2 100 / 20, streaks 3 / 5) are code constants today; promote to env only if lab asks for per-deployment tuning.
- **Per-client lag in milliseconds** — would require an ack-protocol round-trip. We rely on `ws.maxBufferedBytes` as a proxy.
- **End-of-run summary report** (jitter histogram, top P1 coalesce bursts, etc.) — append-only JSONL is intentional for now; offline tools can post-process.
- **Changes to esp32-bridge `/health` JSON shape** — G-C consumes the existing fields (`silenceMs`, `discovered`, `connected`, `packets`).
