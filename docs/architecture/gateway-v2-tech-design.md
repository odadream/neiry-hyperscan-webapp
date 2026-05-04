# Gateway v2 Tech Design

> **Version:** 2.1  
> **Updated:** 2026-04-28  
> **Status:** Draft — pending Phase 0 completion

**Контекст всей системы и порядок фаз относительно Edge/DSP:** см. [planned-architecture-master.md](planned-architecture-master.md) (дорожки G vs D vs E).

## Goal

Build `Gateway v2` for stable real-time delivery from up to 12 Neiry HeadBand Pro devices to TouchDesigner and Dashboard with:

- frame rate **>= 30 FPS** (target 60 FPS where possible),
- deterministic end-to-end latency,
- bounded memory under client backpressure,
- operational visibility and autonomous degradation behavior.

## Scope

- **In scope:**
  - real-time transport and aggregation layer in `apps/gateway`,
  - WS and OSC output contracts for TouchDesigner,
  - per-device status and fleet health dashboard feed,
  - QoS, backpressure, and observability.
- **Out of scope:**
  - BLE firmware logic details on ESP side,
  - DSP algorithm redesign (bandpower/sync math),
  - TouchDesigner scene internals.

## Baseline and problem statement

Current gateway behavior has three hard limitations for 12-device stage operation:

1. EEG flush cadence is ~5 Hz (`200ms`) which is below TD smooth rendering target.
2. `sync.matrix` is broadcast on each incoming update, creating message storms at scale.
3. WS has coarse overflow protection (terminate on large buffer), but no QoS scheduler.

Result: jittery rendering risk, unpredictable latency, and unstable behavior under bursty load.

## Target architecture

```mermaid
flowchart LR
  ingressLsl[LSLIngress] --> normalizeBus[NormalizedEventBus]
  ingressOsc[OSCIngress] --> normalizeBus
  ingressEsp[ESPBridgeIngress] --> normalizeBus

  normalizeBus --> frameClock[FrameClock30or60Hz]
  normalizeBus --> healthState[HealthStateEngine]

  frameClock --> frameAssembler[FrameAssembler]
  healthState --> frameAssembler

  frameAssembler --> wsTransport[WSTransportQoS]
  frameAssembler --> oscTransport[OSCTransportBatch]
  frameAssembler --> dashboardFeed[DashboardFeed]

  wsTransport --> touchDesignerWs[TouchDesignerWS]
  oscTransport --> touchDesignerOsc[TouchDesignerOSC]
  dashboardFeed --> dashboardUi[DashboardUI]
```

## Data model v2

### Device topology

- `deviceCount`: up to 12.
- `espNodeCount`: expected 4 ESP nodes.
- `devicesPerEsp`: target 3 (**preliminary** — requires ESP32 capacity validation, see Phase D).

### Frame semantic

Gateway publishes one **frame snapshot** at fixed cadence (`33.33ms` for 30Hz, `16.67ms` for 60Hz):

- `frameId`, `tsGateway`, `fpsTarget`,
- per-device bandpower `{theta, alpha, beta, gamma}`,
- sync matrix snapshot across all active devices,
- status delta (connected, streaming, battery, quality flags).

No per-value immediate broadcast to clients for high-volume topics.

## Output contracts

### WebSocket contract (`ws://...`)

Message types:

- **`td.frame.v1`** — compact frame (opt-in via `GATEWAY_V2_FRAME_MODE=true`). _Implemented 2026-05-03 (G-A)._
- Legacy types when frame mode is **off**: `device.state`, `device.battery`, `dsp.bandpower`, `sync.matrix`. When frame mode is **on**, WebSocket does **not** emit `dsp.bandpower` or `sync.matrix` (clean cut); clients use `td.frame.v1` for bandpower + sync + `statusDelta` (real per-tick delta; full snapshot on new WS connect).

Payload shape for `td.frame.v1`:

```json
{
  "type": "td.frame.v1",
  "frameId": 102944,
  "ts": 1777777777777,
  "fpsTarget": 30,
  "devices": [
    { "id": "c0:33:3e:e4:e5:1c", "theta": 0.42, "alpha": 0.75, "beta": 0.19, "gamma": 0.08 }
  ],
  "sync": {
    "metric": "plv",
    "bands": ["theta", "alpha", "beta", "gamma"],
    "pairs": [
      { "a": "c0:33:3e:e4:e5:1c", "b": "fc:e3:27:df:34:61", "v": [0.81, 0.65, 0.43, 0.31] }
    ]
  },
  "statusDelta": [
    { "id": "c0:33:3e:e4:e5:1c", "state": "streaming", "battery": 87, "quality": "ok" }
  ]
}
```

### OSC contract

Two modes:

1. **Legacy mode** (default for v2 transition):
   - `/neiry/<id>/theta|alpha|beta|gamma`
   - `/neiry/sync/<pair>/<metric>/<band>`
2. **Compact frame mode** (G-B, opt-in) — one OSC message per tick:
   - Address **`/neiry/compact/v1`**, single string argument: minified JSON `{ "v":1, "ts":…, "devices":[{ "id":"<mac>", "theta", "alpha", "beta", "gamma", "c", "y", "bat?" }], "avg"?, "sync"? }`.
   - `c` / `y` = connected / streaming as `0`/`1` floats; optional `sync` array `{p,m,b,v}` for pair / metric / band / value.
   - Enable in DSP: `osc.compact_gateway` in `apps/dsp-engine/config.json`, or env **`GATEWAY_OSC_COMPACT_MODE=true`** when starting `main.py` (sets `compact_gateway` at runtime). Gateway **always** parses this address alongside legacy bundle ingress.

Gateway v2 **defaults to legacy expanded bundles** to avoid breaking existing deployments. Compact reduces UDP datagram size and Gateway parse work when enabled.

## Scheduling and QoS

### Priority classes

- `P0`: control/status/alerts (`device.state`, watchdog alerts).
- `P1`: `td.frame.v1` to TD clients.
- `P2`: debug/raw streams.

### Backpressure policy

- For `P1` frame stream:
  - keep only latest frame per client queue,
  - drop stale unsent frames (replace policy),
  - never accumulate unbounded frame backlog.
- For `P2`:
  - aggressive drop-first.
- For `P0`:
  - guaranteed delivery attempt with bounded retry.

### Latency budget (target)

**Gateway internal overhead only:**
- Ingress normalize: <= 5ms
- Frame assembly: <= 6ms
- WS/OSC enqueue: <= 5ms
- Total gateway overhead per frame: <= 16ms (for 60Hz viability), <= 20ms acceptable at 30Hz.

**End-to-end (realistic baseline):**
- BLE → CLI: ~4–8 ms
- CLI → LSL → Python bridge: ~10–20 ms
- Python DSP (FFT bandpower / sync): ~20–50 ms
- OSC/batch ingress → Gateway: ~1–5 ms
- Gateway overhead: <= 16 ms
- **Total:** ~50–100 ms

> Gateway v2 reduces jitter and burstiness, but does not remove DSP pipeline latency. To reach < 50 ms end-to-end, a future phase must consider moving DSP into Gateway or a co-located worker.

## Capacity planning

### Core assumptions

- 12 devices, 4 band metrics each.
- Sync matrix pairs: `12*11/2 = 66`.
- Bands per pair: 4.

Values per frame:

- Bandpower: `12*4 = 48`.
- Sync (`1 metric`): `66*4 = 264`.
- Sync (`3 metrics`): `792`.

At 30 FPS:

- `1 metric`: `~7,920` values/sec.
- `3 metrics`: `~23,760` values/sec.

This is feasible in Node.js with frame-batched transport and strict QoS, but not with per-value broadcasts.

## Health and self-diagnostics

Gateway v2 exposes:

- frame production rate (`actualFps`, `frameJitterMs`),
- client delivery lag (`wsClientLagMs`, drop rate),
- per-device freshness (`lastBandpowerMs`, `lastSyncMs`),
- reconnect counters (per device and per ESP node),
- system mode: `normal | degraded | recovery`.

Automatic degradation:

- if CPU or queue pressure rises:
  - step down from 60Hz to 30Hz,
  - reduce sync metric set (`3 -> 1`) temporarily,
  - keep status + bandpower priority.

## Dashboard status model

Dashboard must show:

- 12-device grid with color-coded state,
- per-device battery, packet loss, reconnect count,
- ESP node mapping (`espId -> deviceIds`),
- gateway frame health (fps, jitter, dropped frames),
- active degradation mode and recovery actions.

## Implementation plan

### Phase 0: Ingress normalization (Prerequisite) — _done 2026-05-03_

> **Blocking for Phase A.** Without this, `FrameAssembler` would still be fed by an event storm from Python DSP.

1. **Batch protocol from Python DSP to Gateway.** _Implemented via OSC bundles, 30 Hz._
   - `apps/dsp-engine/src/main.py` runs the update loop at `osc.frame_rate_hz` (default 30) and emits **one OSC bundle per tick** to Gateway via `OSCSender.send_frame_to_gateway` (`apps/dsp-engine/src/osc_sender.py`). The bundle carries bandpower, quality, status (and sync pairs when enabled) for all devices.
   - Gateway parses every message in the bundle: see `parseAll` in `apps/gateway/src/osc-listener.ts` (previously the parser only delivered the first message of a bundle).
   - Gateway `Unifier` coalesces `dsp.bandpower` and `sync.matrix` updates into one broadcast per tick (`GATEWAY_FRAME_INTERVAL_MS`, default 33) — see `flushFrame()` in `apps/gateway/src/unifier.ts`.
   - Ports: DSP → Gateway `7000`, DSP → TD `7002` (TD stays per-message because `OSC In CHOP` does not reliably parse bundles). Topology recorded in `docs/architecture/planned-architecture-master.md` §6.2.
   - Fallback: `osc.bundle_mode = false` reverts the Gateway channel to per-message OSC for debug.

2. **ESP32-bridge GatewayClient resilience.** _Done in Phase A (2026-05-03)._
   - Exponential backoff reconnect in `apps/esp32-bridge/src/transport/gateway-client.ts` (500 ms → cap 30 s, ±20% jitter).
   - `getStatus()` / `/health.gateway` exposes `state`, `reconnectAttempts`, `url`.

### Phase A: Frame pipeline — _done 2026-05-03_

1. `FrameClock` and `FrameAssembler` in `apps/gateway/src`.
2. Frame snapshot assembly from normalized ingress (OSC bundle batching hooks in `OSCListener` + Unifier `oscBatchEnd`).
3. Feature flag `GATEWAY_V2_FRAME_MODE` (default **`false`** in code; **`start-services.ps1`** sets **`true`** unless `-LegacyFrameMode`).
   - When `false`: legacy **`dsp.bandpower`** / **`sync.matrix`** WS broadcast unchanged.
   - When `true`: **clean cut** — no legacy bandpower/sync on WS; **`td.frame.v1`** only for those streams; **`statusDelta`** is a real delta (full snapshot for new WS clients via `sendSnapshot`).
4. `td.frame.v1` on WebSocket when flag is enabled. Smoke: `apps/gateway/tests/smoke_ga_frame.mjs`; gate: `scripts/g-a-frame-gate.ps1`. Runbook: `docs/ops/g-a-frame-pipeline.md`.

### Phase A.5: QoS quick win (parallel with A) — _done 2026-05-03_

1. **Per-client outbound queue** in `apps/gateway/src/websocket-server.ts` (`GatewayWebSocketServer`):
   - `broadcast` / `sendTo` enqueue pre-serialized JSON per socket; `setImmediate` drain loop.
   - **P1 (`td.frame.v1`):** single pending slot — newer frame overwrites unsent (latest-only).
   - **Other types:** FIFO max **512**; overflow drops oldest entries (slow consumer).
   - Drain respects `ws.bufferedAmount` soft cap (**75%** of max) to avoid piling into kernel buffer.
2. **`MAX_BUFFERED_AMOUNT`:** per-socket cap lowered from **100 MB** to **4 MiB** for backpressure semantics (pause drain until the client drains TCP, instead of holding 100 MB in flight).

### Phase B: Full QoS transport + OSC compact — _done 2026-05-03_

1. **Priority scheduler (`P0 > P1 > P2`)** — `classifyWsOutboundPriority` + `WSTransportQoS` in `apps/gateway/src/websocket-server.ts`; per-client queues: P0 FIFO (cap 96), P1 latest-only `td.frame.v1`, P2 FIFO (cap 384 → 96 under summed P2 backlog > 600).
2. **Metrics / pressure** — counters `p0Dropped`, `p2Dropped`, `p1Coalesced` via `GatewayWebSocketServer.getTransportQoSCounters()`; periodic P2 backlog sampler (5 s). Automatic CPU-based throttle deferred to observability phase.
3. **OSC compact** — DSP `OSCSender._send_compact_gateway_json` + `osc.compact_gateway` / env `GATEWAY_OSC_COMPACT_MODE`; Gateway `Unifier.applyCompactGatewayJson` for `/neiry/compact/v1`.
4. **Legacy default** — expanded OSC bundles unchanged when `compact_gateway` is false.

### Phase C: Observability — _done 2026-05-03_

1. **`gateway.health.v1`** — assembled at `GATEWAY_HEALTH_INTERVAL_MS` (default 1 s) by `apps/gateway/src/health-reporter.ts` from four sources:
   - **FrameClock** — `rateHz`, `actualFps`, `jitterMs` (sample stddev of inter-tick gaps), `ticks`.
   - **Unifier** — `getDeviceFreshness(now)` returns per-device `lastBandpowerMs` / `lastSyncMs` (`null` until first sample).
   - **GatewayWebSocketServer** — `getOutboundMetrics()` (clientCount / maxBufferedBytes / queuedP1 / queuedP2) + `getTransportQoSCounters()` (`p0Dropped`, `p2Dropped`, `p1Coalesced`).
   - **SystemMonitor** — `checkESP32Fleet()` now propagates per-bridge `silenceMs`, `discovered`, `connected`, `packets` from `/health.status`.
2. **Transport** — `gateway.health.v1` is classified as **P0** (strict FIFO, no coalescing) so observability never gets coalesced under load.
3. **JSONL** — same payload appended to `var/logs/gateway/run-<iso>.jsonl` (override dir via `GATEWAY_HEALTH_LOG_DIR`); file closed on `SIGINT`/`SIGTERM`. No end-of-run summary in this phase — append-only stream is intentional.
4. **Disable** — `GATEWAY_SKIP_HEALTH=true` skips both WS broadcast and JSONL writer (used by headless gates that don't need observability).
5. **Mode flag** — `mode = 'degraded'` is a **heuristic signal** for operators (`actualFps` vs **nominal** `GATEWAY_FRAME_RATE_HZ`, not the halved clock — so G-C.5 cannot hide sustained under-performance). It does not by itself change behaviour; **G-C.5** applies separate hysteresis-gated actions (below).
6. **Dashboard** — `WSGatewayHealthV1` type in `apps/dashboard/src/lib/protocol.ts`, `useHealthStore` zustand store, compact "Gateway Health" block in `Sidebar.tsx` (FPS / jitter, WS clients + drops, ESP32 fleet rows, `mode` badge).
7. **Smoke / gate** — `apps/gateway/tests/smoke_gc_health.mjs` (shape + count + JSONL line count) wrapped by `scripts/g-c-health-gate.ps1`, which also runs `smoke_ga_frame.mjs` as a `td.frame.v1` regression so HealthReporter cannot silently starve the FrameClock.

Runbook: [`docs/ops/g-c-observability.md`](../ops/g-c-observability.md).
Protocol: [`docs/protocols/gateway-websocket-api.md` §`gateway.health.v1`](../protocols/gateway-websocket-api.md#gatewayhealthv1-g-c-observability).

### Phase C.5: Auto-degradation — _done 2026-05-03_

1. **`GatewayDegradationController`** (`apps/gateway/src/gateway-degradation.ts`) — invoked from `HealthReporter` once per health interval with `{ actualFps, p2Delta }`. **Enter:** 3 consecutive bad intervals (`actualFps < 0.8 * nominal` **or** `p2Delta > 100`). **Exit:** 5 consecutive good intervals while degraded (`actualFps >= 0.85 * current clock target` **and** `p2Delta <= 20`). Current clock target is `floor(nominal/2)` while degraded, else nominal.
2. **Frame pipeline** — `Unifier.applyPipelineDegradation(active)` calls `FrameClock.setRateHz`, `FrameAssembler.setFpsTarget` (keeps `td.frame.v1.fpsTarget` aligned), `FrameAssembler.setSyncBandsReduced` (4 bands → `['theta']` only in `sync.pairs[].v`), and `GatewayWebSocketServer.setGc55TransportDegraded`.
3. **Transport** — while degraded, P2 enqueue cap is forced to **48** (`P2_FIFO_MAX_GC55`) regardless of the 5 s pressure sampler baseline; clearing degradation re-runs pressure sampling.
4. **`GATEWAY_AUTO_DEGRADE`** — defaults to **on** when `GATEWAY_V2_FRAME_MODE=true` (unset env mirrors frame mode). Set `false` to disable the controller entirely. Auto-degrade is not wired when `GATEWAY_SKIP_HEALTH=true` (no 1 Hz tick to drive hysteresis).
5. **Health payload** — `degradation: { active, nominalFpsTarget, effectiveFrameRateHz }` mirrors applied state; Dashboard shows a `degrade` outline badge when `active`.

### Phase G-D: Dashboard v3 + DSP command plane _(done 2026-05-03)_

Implementation was tracked as **D-0 … D-8** in the product plan (single branch family `feat/dsp-engine-12-devices` + `feat/dashboard-v3`).

| Subphase | Scope |
|----------|--------|
| **D-0** | `protocol.ts` v1 types + scoped commands; `deviceRegistry.ts` (12 slots); stub Zustand stores; `AppShell` routing. |
| **D-1** | v3 layout: `TopBar`, `GlobalControlsBar`, 12× `DeviceCard`, `SystemStatusPanel`, Sidebar drawer. |
| **D-2** | `SyncGraph` (Cytoscape) + fallback `SyncHeatmap`. |
| **D-3** | DSP `control_server.py` (:8082); Gateway `CommandExecutor` relay; bridge `POST /reboot`; `smoke_command_relay.mjs`. |
| **D-4** | DSP OSC JSON (`quality.v1`, `artifact.v1`, `impedance.v1`, `session.v1`, `calibration.*.v1`); Gateway `Unifier` ingest + WS QoS; `sync.matrix.v1` from pair state; `JawClenchDetector` duplicate `__init__` fix. |
| **D-5** | `ChannelQualityBars`, `CalibrationPanel`, `ImpedanceModal` on `device.impedance.v1`; feature flags on. |
| **D-6** | `RecordingPanel`, per-device session filter, bipolar toggle + DSP label map, `ArtifactStrip`. |
| **D-7** | `system-reboot.ts` (DSP stop → CLI `disconnect_all` → bridge reboot(s) → wait → `ble_rescan`); Dashboard confirm + progress dialog. |
| **D-8** | `smoke_dashboard_v3_protocol.mjs`, `g-d-dashboard-gate.ps1`, [`docs/ops/dashboard-v3.md`](../ops/dashboard-v3.md), WS API changelog. |

### Phase D: Validation

#### D.1 ESP32 capacity gate
Before scaling to 12 devices, validate ESP32-C5 firmware capacity:
- 1 ESP × 3 headbands,
- 30 min continuous run,
- Metrics: serial packet loss, reconnect count, ESP CPU/utilization if available.
- If 3 devices per ESP is unstable, revise topology to 6×2 or 8×1.5 (asymmetric).

#### D.2 Full 12-device test matrix
- Target topology: 4 ESP × 3 headbands (or revised topology from D.1).
- Run durations: 30 min / 60 min / 120 min.
- Acceptance criteria:
  - stable >=30 FPS actual,
  - frame drop rate < 1% for P1,
  - no uncontrolled memory growth,
  - automatic recovery from at least one induced device disconnect per ESP.

## Risks and mitigations

| Risk | Likelihood | Impact | Mitigation |
|------|------------|--------|------------|
| **Python DSP sends event storm** | High | High | Phase 0: batch protocol. If blocked, frame pipeline gains are nullified. |
| **ESP32 firmware cannot hold 3 stable BLE streams** | Medium | High | Phase D.1 capacity gate. Revise topology before full test. |
| **Sync computation too heavy at 12 devices, high cadence** | Medium | Medium | Compute in worker thread/process; cache frame snapshots; reduce to 1 metric under pressure. |
| **TD client lag on large payloads** | Medium | Medium | Binary WS option (msgpack) and sparse status deltas. |
| **Mixed old/new clients during transition** | High | Medium | Protocol versioning (`td.frame.v1`) and dual-mode feature flags. Legacy default. |
| **GatewayClient disconnects and never recovers** | Medium | High | Phase 0: exponential backoff reconnect. |

## Compatibility strategy

- Keep existing WS message types during transition.
- Run dual mode (`legacy + frame`) behind flags.
- Default OSC output remains legacy mode; compact mode is opt-in.
- Remove legacy hot paths only after soak test pass and TD scene migration is confirmed.

## Definition of done

Gateway v2 is done when all are true:

1. **Phase 0 complete:** DSP batch ingress and ESP32 reconnect are operational.
2. **ESP32 capacity validated:** 1 ESP node stably handles 3 headbands for >=30 min.
3. `12 devices` run in production-like setup (or revised topology validated).
4. TouchDesigner receives smooth frame stream >=30 FPS for >=60 min.
5. Dashboard reflects real-time fleet status and gateway health.
6. Recovery actions are automatic and observable.
7. Load test report is captured and reproducible in `var/logs/`.
