# Gateway WebSocket API

> **Version:** 1.0.0  
> **Endpoint:** `ws://localhost:8081` (default, configurable via `GATEWAY_WS_PORT`)  
> **Protocol:** JSON over WebSocket  
> **Broadcast model:** Gateway pushes messages to all connected clients. No subscription required.

---

## OSC ingress (DSP → Gateway)

Default: expanded **OSC bundles** on `GATEWAY_OSC_PORT` (default **7000**), one bundle per frame from `apps/dsp-engine` when `osc.bundle_mode` is true.

**Compact mode (G-B, optional):** single message **`/neiry/compact/v1`** with one string argument (minified JSON). Same semantic content as the expanded bundle (per-device bandpower + status; optional `avg`, `sync`). Enable in DSP via `osc.compact_gateway` in config or environment **`GATEWAY_OSC_COMPACT_MODE=true`** when launching the DSP process. Gateway parses compact messages alongside legacy paths.

For external OSC consumers that map up to 12 devices to custom scene/runtime objects, see the companion contract: [`osc-agent-object-binding-api.md`](./osc-agent-object-binding-api.md).

---

## Quick Start

Connect any WebSocket client to the Gateway and listen for incoming JSON messages.

```javascript
const ws = new WebSocket('ws://localhost:8081');

ws.onopen = () => console.log('Connected to Gateway');

ws.onmessage = (event) => {
  const msg = JSON.parse(event.data);
  console.log('Type:', msg.type, 'Payload:', msg);
};
```

```python
import websocket, json

ws = websocket.create_connection("ws://localhost:8081")
while True:
    msg = json.loads(ws.recv())
    print(f"Type: {msg['type']}")
```

---

## Message Types (Inbound → Client)

All messages have a `type` field. The remaining fields depend on the type.

### Frame mode (`GATEWAY_V2_FRAME_MODE`)

When **`GATEWAY_V2_FRAME_MODE=true`**, the Gateway emits **`td.frame.v1`** at `GATEWAY_FRAME_RATE_HZ` (default **30**) and **does not** broadcast legacy **`dsp.bandpower`** or **`sync.matrix`** on WebSocket (clean cut). Other message types (`device.info`, `device.eeg`, `system.status`, `command.ack`, etc.) behave as before; in frame mode some high-rate status paths are folded into **`statusDelta`** inside the frame (see runbook [`g-a-frame-pipeline.md`](../ops/g-a-frame-pipeline.md)).

When **`GATEWAY_V2_FRAME_MODE=false`** (code default), legacy **`dsp.bandpower`** and **`sync.matrix`** remain available for older TouchDesigner patches.

| `GATEWAY_V2_FRAME_MODE` | `td.frame.v1` | `dsp.bandpower` | `sync.matrix` | `device.eeg` / `device.info` / `device.battery`* / `device.state`* / `device.stats`* / `system.status` / `command.ack` |
|------------------------|---------------|-----------------|---------------|------------------------------------------------------------------------------------------------------------------------|
| `false`                | no            | yes             | yes           | yes                                                                                                                    |
| `true`                 | yes           | **no**          | **no**        | yes                                                                                                                    |

\*In frame mode, prefer **`td.frame.v1.statusDelta`** for state/battery/quality coalescing; standalone `device.battery` / `device.state` / `device.stats` may be reduced or omitted where duplicated—see runbook.

---

### `td.frame.v1`

Compact per-tick snapshot for dashboards and TD-style clients (enabled when `GATEWAY_V2_FRAME_MODE=true`).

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
    { "id": "c0:33:3e:e4:e5:1c", "state": "streaming", "battery": 87, "quality": "ok", "rssi": -42, "packetLossPercent": 0.5 }
  ]
}
```

| Field | Type | Description |
|-------|------|-------------|
| `frameId` | number | Monotonic counter per Gateway process |
| `ts` | number | Epoch ms (assembly time) |
| `fpsTarget` | number | Configured frame rate (e.g. 30) |
| `devices` | array | One entry per device with current bandpower |
| `devices[].id` | string | Device MAC (lowercase) |
| `devices[].theta` … `gamma` | number | Bandpower [0–1] |
| `sync` | object | Single selected metric (`plv` by default), band order in `bands`, one `v` per pair aligned to `bands` |
| `sync.pairs[].a`, `.b` | string | MACs of the pair |
| `sync.pairs[].v` | number[] | Length = `bands.length` |
| `statusDelta` | array | **Delta:** only devices whose `state` / `battery` / `quality` / `rssi` / `packetLossPercent` changed since the previous frame. New WebSocket clients receive one full snapshot (all devices) on connect. |

**Rate:** `GATEWAY_FRAME_RATE_HZ` (default 30 Hz). No `td.frame.v1` messages are sent when there is no bandpower for any device yet (empty assembly).

**Transport (G-A.5):** the Gateway uses a per-connection outbound queue. For `td.frame.v1`, only the **latest** unsent frame is kept if the client falls behind; other message types are queued with a bounded FIFO (oldest dropped under sustained backpressure). TCP `bufferedAmount` per socket is capped at **4 MiB** before the server pauses enqueue. Clients should still read the socket promptly for lowest latency.

---

### `gateway.health.v1` *(G-C, observability)*

Gateway emits one **`gateway.health.v1`** snapshot per `GATEWAY_HEALTH_INTERVAL_MS` (default **1000 ms**, override via env). The same JSON line is appended to **`var/logs/gateway/run-<iso>.jsonl`** (controlled by `GATEWAY_HEALTH_LOG_DIR`). Set **`GATEWAY_SKIP_HEALTH=true`** to disable both the WS broadcast and the JSONL write (useful for headless gates). **`GATEWAY_AUTO_DEGRADE`** (default mirrors `GATEWAY_V2_FRAME_MODE`) enables **G-C.5** hysteresis-driven pipeline + transport changes described under `degradation` below.

`gateway.health.v1` is classified as **P0** (strict FIFO, no coalescing) so observability messages are never dropped even when the P1/P2 lanes are under backpressure.

```json
{
  "type": "gateway.health.v1",
  "ts": 1714123456789,
  "uptimeMs": 12345,
  "fps":  { "target": 30, "actual": 29.13, "jitterMs": 0.61, "ticks": 549 },
  "ws":   { "clientCount": 2, "maxBufferedBytes": 0, "queuedP1": 0, "queuedP2": 0 },
  "qos":  { "p0Dropped": 0, "p2Dropped": 0, "p1Coalesced": 87 },
  "devices": [
    { "id": "fc:e3:27:df:34:61", "lastBandpowerMs": 33, "lastSyncMs": 33 }
  ],
  "espNodes": [
    {
      "id": "E1",
      "healthy": true,
      "silenceMs": 8,
      "discovered": 3,
      "connected": 2,
      "controlPort": 18777,
      "packets": 125000,
      "firmwareVersion": "1.0.0",
      "bridgeReady": true,
      "edgeRegistryLabel": "E1",
      "edgeMismatch": false
    }
  ],
  "osc": {
    "listenPort": 7002,
    "datagrams": 4200,
    "lastDatagramMs": 1714123456780,
    "silenceMs": 12
  },
  "mode": "normal",
  "degradation": {
    "active": false,
    "nominalFpsTarget": 30,
    "effectiveFrameRateHz": 30
  }
}
```

| Field | Type | Description |
|-------|------|-------------|
| `ts` | number | Epoch ms when this snapshot was assembled. |
| `uptimeMs` | number | Time since `HealthReporter.start()`. |
| `fps.target` | number | Current **FrameClock** configured rate (equals `GATEWAY_FRAME_RATE_HZ` in normal operation; **half** of nominal while G-C.5 degradation is active). |
| `fps.actual` | number | Measured FrameClock rate over its sliding window. |
| `fps.jitterMs` | number | Sample stddev of inter-tick gaps, ms. |
| `fps.ticks` | number | FrameClock tick counter since process start. |
| `ws.clientCount` | number | Currently connected WS clients. |
| `ws.maxBufferedBytes` | number | Worst-case `bufferedAmount` across clients. |
| `ws.queuedP1` | number | Sum of pending P1 (`td.frame.v1`) slots across clients (0 or N). |
| `ws.queuedP2` | number | Sum of pending P2 FIFO lengths across clients. |
| `qos.p0Dropped` | number | Cumulative P0 enqueue drops (only on full backpressure). |
| `qos.p2Dropped` | number | Cumulative P2 oldest-message drops (capacity exceeded). |
| `qos.p1Coalesced` | number | Cumulative P1 frames replaced before send (latest-only policy). |
| `devices[]` | array | Per-device freshness; `lastBandpowerMs` / `lastSyncMs` are `null` until first sample. |
| `espNodes[]` | array | ESP32 fleet bridges from `SystemMonitor.checkESP32Fleet()` (empty if no fleet). Each node: `id`, `healthy`, `silenceMs`, `discovered`, `connected`, `controlPort`, optional `packets`, `firmwareVersion` (from firmware `bridge.ready`), `bridgeReady`, `edgeRegistryLabel`, `edgeMismatch` (USB swap vs `ESP32_MODULE_ID`). |
| `osc` | object | **2026-05:** UDP OSC ingress on `127.0.0.1:listenPort`: `datagrams` since Gateway start, `lastDatagramMs`, `silenceMs` since last datagram (`null` if none yet). |
| `mode` | string | Heuristic operator signal: `degraded` if `actualFps < 0.8 * nominalFpsTarget` **or** P2 drop rate > 100/interval. Compared against **nominal** `GATEWAY_FRAME_RATE_HZ`, not the halved clock, so a slow stack still reads `degraded` even after G-C.5 halves the tick rate. |
| `degradation.active` | boolean | **G-C.5:** hysteresis-applied auto-degradation (halved frame rate, single sync band in `td.frame.v1`, P2 cap 48). |
| `degradation.nominalFpsTarget` | number | Always `GATEWAY_FRAME_RATE_HZ` (baseline before halving). |
| `degradation.effectiveFrameRateHz` | number | Same as `fps.target` after the controller tick (redundant but stable for UI). |

Full runbook: [`docs/ops/g-c-observability.md`](../ops/g-c-observability.md).

---

### `device.info`
Sent when a new device appears in the registry or when the client first connects.

```json
{
  "type": "device.info",
  "deviceId": "fc:e3:27:df:34:61",
  "serial": "822058",
  "macShort": "3461",
  "name": "Headband Pro",
  "color": "2",
  "status": "active"
}
```

| Field | Type | Description |
|-------|------|-------------|
| `deviceId` | string | Full BLE MAC address (lowercase) |
| `serial` | string | Factory serial number (e.g. `822058`) |
| `macShort` | string | Last 4 hex digits of MAC uppercase (`3461`) |
| `name` | string | Human-readable name |
| `color` | string | User-assigned label (`1`, `2`, `3` ...) |
| `status` | string | `active`, `validated`, `unpaired`, `failed` |

---

### `device.eeg`
Batched EEG samples flushed every 100 ms (50 Hz effective). One message per device per batch.

```json
{
  "type": "device.eeg",
  "deviceId": "fc:e3:27:df:34:61",
  "ts": 1714123456789,
  "samples": {
    "O1": [12.3, 12.5, 12.1, ...],
    "T3": [-45.2, -44.8, -45.5, ...],
    "T4": [8.1, 8.3, 8.0, ...],
    "O2": [-2.1, -2.0, -2.2, ...]
  }
}
```

| Field | Type | Description |
|-------|------|-------------|
| `deviceId` | string | Device MAC |
| `ts` | number | Epoch timestamp (ms) of batch start |
| `samples` | object | Keys = channel names, Values = array of µV floats |

**Channel names:** `O1`, `T3`, `T4`, `O2` (Headband Pro 4-ch).  
**Batch size:** ~5 samples per message (250 Hz ÷ 50 Hz flush).

---

### `dsp.bandpower`

> **Frame mode:** omitted when `GATEWAY_V2_FRAME_MODE=true` — use **`td.frame.v1`** instead.

FFT bandpower per device, computed by `lsl-bandpower-osc.py` and forwarded via OSC.

```json
{
  "type": "dsp.bandpower",
  "deviceId": "fc:e3:27:df:34:61",
  "theta": 0.12,
  "alpha": 0.34,
  "beta": 0.21,
  "gamma": 0.08
}
```

| Field | Type | Description |
|-------|------|-------------|
| `deviceId` | string | Device MAC or `"all"` for averaged value |
| `theta` | number | Theta power [0–1] |
| `alpha` | number | Alpha power [0–1] |
| `beta` | number | Beta power [0–1] |
| `gamma` | number | Gamma power [0–1] |

**Rate:** ~30 Hz per device.

---

### `sync.matrix`

> **Frame mode:** omitted when `GATEWAY_V2_FRAME_MODE=true` — use **`td.frame.v1.sync`** instead.

Inter-brain synchrony metrics (computed by `lsl-intersync-osc.py`).

```json
{
  "type": "sync.matrix",
  "pairs": [
    {
      "devices": ["c3:d3:02:0e:6a:a8", "fc:e3:27:df:34:61"],
      "plv": { "theta": 0.45, "alpha": 0.67, "beta": 0.32, "gamma": 0.11 },
      "wpli": { "theta": 0.41, "alpha": 0.62, "beta": 0.28, "gamma": 0.09 },
      "coherence": { "theta": 0.38, "alpha": 0.55, "beta": 0.25, "gamma": 0.08 }
    }
  ]
}
```

| Field | Type | Description |
|-------|------|-------------|
| `pairs` | array | List of synchrony pairs |
| `devices` | [string, string] | MAC addresses of the pair |
| `plv` | object | Phase Locking Value per band |
| `wpli` | object | Weighted Phase Lag Index per band |
| `coherence` | object | Magnitude squared coherence per band |

**Rate:** ~10 Hz.

---

### `device.battery`
Battery level update (from OSC `/neiry/status/<shortId>/battery`).

```json
{
  "type": "device.battery",
  "deviceId": "fc:e3:27:df:34:61",
  "level": 68
}
```

| Field | Type | Description |
|-------|------|-------------|
| `deviceId` | string | Device MAC |
| `level` | number | Battery % (0–100) |

---

### `device.state`
Connection state change (from OSC `/neiry/status/<shortId>/connected`).

```json
{
  "type": "device.state",
  "deviceId": "fc:e3:27:df:34:61",
  "state": "streaming",
  "rssi": null
}
```

| Field | Type | Description |
|-------|------|-------------|
| `deviceId` | string | Device MAC |
| `state` | string | `disconnected` \| `connecting` \| `connected` \| `streaming` |
| `rssi` | number \| null | BLE signal strength in dBm (null when unknown). Also present in `td.frame.v1.statusDelta` for frame-mode clients. |

---

### `device.stats`
Packet statistics (from OSC `/neiry/status/<shortId>/...`).

```json
{
  "type": "device.stats",
  "deviceId": "fc:e3:27:df:34:61",
  "packetsReceived": 15234,
  "packetsLost": 0,
  "packetLossPercent": 0,
  "effectiveSampleRate": 250
}
```

| Field | Type | Description |
|-------|------|-------------|
| `packetsReceived` | number | Total BLE packets received |
| `packetsLost` | number | Detected missing packets |
| `packetLossPercent` | number | Loss % |
| `effectiveSampleRate` | number | Actual Hz (should be ~250) |

**Rate:** ~1 Hz.

---

### `system.status`
System health snapshot (adapters, modules, ports).

```json
{
  "type": "system.status",
  "modules": {
    "cli": true,
    "lsl_bridge": true,
    "bandpower_osc": true
  },
  "ports": {
    "osc": 7002,
    "websocket": 8081,
    "lsl": "auto"
  },
  "adapters": [
    { "name": "Win:windows_intel", "status": "ok" }
  ],
  "timestamp": 1714123456789
}
```

**Rate:** every 5 seconds.

---

## G-D Dashboard v3 contracts _(active)_

The following messages are part of milestone **G-D** (Dashboard v3). They are defined in `apps/dashboard/src/lib/protocol.ts` and emitted by the Gateway when DSP sends matching OSC JSON blobs (or when internal sequencers run, e.g. system reboot).

- **`device.quality.v1`** — per-device channel quality (`good`/`fair`/`bad` per channel + `notOnHead`), 1 Hz, classified WS **P2**.
- **`device.artifacts.v1`** — burst of artifact events (blink/jaw_clench/saturation/baseline_drift), sporadic, WS **P2**.
- **`device.impedance.v1`** — replaces the legacy `device.impedance` placeholder; kΩ per channel + ts, ~0.1 Hz, WS **P2**.
- **`session.status.v1`** — recording session metadata (sessionId, recording, startedAt, path, devices), emitted on DSP recorder transitions (and when Gateway mirrors state), WS **P0**.
- **`calibration.status.v1`** — per-device calibration state (`idle|running|done|failed` + 0..1 progress + optional baseline), WS **P2**.
- **`system.reboot.status.v1`** — Gateway-side reboot sequencer progress (step/totalSteps/message/ok/done), WS **P0**.
- **`sync.matrix.v1`** *(optional dedicated channel)* — full PLV/wPLI/Coherence × all bands × all pairs, ~5 Hz, WS **P2**. When off, Dashboard derives a single-metric view from `td.frame.v1.sync` instead.

## Outbound Messages (Client → Gateway)

The client can send commands to control devices. Gateway forwards them to the CLI process (per-device + global), the DSP control server (session/calibration), or runs them itself (system reboot).

### Legacy command shape (still accepted)

```json
{
  "type": "command",
  "action": "connect",
  "deviceId": "fc:e3:27:df:34:61"
}
```

**Per-device actions:** `connect`, `disconnect`, `start`, `stop`  
**Global actions (no `deviceId`):** `start_all`, `stop_all`, `scan`, `release`

### G-D scoped command shape (preferred)

```json
{
  "type": "command",
  "scope": "session",
  "action": "start",
  "params": { "devices": ["1", "3", "4"] },
  "id": "c-1734400000-abc"
}
```

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `type` | string | yes | Must be `"command"` |
| `scope` | string | yes | `global`, `device`, `session`, `calibration`, `system`, `fleet` |
| `action` | string | yes | Scope-specific verb (see table below) |
| `deviceId` | string | scope=device | Device id (label or MAC) |
| `params` | object | no | Action-specific arguments |
| `id` | string | no | Correlation id, echoed in matching `command.ack.id` |

**Scoped action matrix:**

- `global` → `scan`, `connect_all`, `disconnect_all`, `start_all`, `stop_all`, `pair_mode`, `release`
- `device` → `connect`, `disconnect`, `start`, `stop`, `validate`, `bipolar.toggle`
- `session` → `start`, `stop`
- `calibration` → `start`
- `system` → `reboot`
- `fleet` → `fleet.start` (spawn orchestrator + logs under `var/logs/fleet/`), `fleet.stop` (fleet HTTP `/shutdown`), `fleet.reboot_module` (requires `params.moduleId`, e.g. `E1`; Gateway `POST`s that bridge’s `/reboot`)

### Acknowledgment response

Gateway broadcasts the result to all clients:

```json
{
  "type": "command.ack",
  "action": "connect",
  "status": "success",
  "message": "Device connected."
}
```

---

## Data Flow Architecture

```
┌─────────────┐   BLE    ┌─────┐   LSL    ┌─────────────────┐
│  Headband   │─────────→│ CLI │─────────→│ lsl-bandpower   │
│   Pro 1-3   │          │     │          │    -osc.py      │
└─────────────┘          └─────┘          └────────┬────────┘
                                                    │ OSC
                                                    ↓ 7002
┌─────────────────────────────────────────────────────────────┐
│                      Gateway (port 8081)                    │
│  ┌────────────┐  ┌────────────┐  ┌──────────────────────┐  │
│  │ LSL Inlet  │  │ OSC Listen │  │   WebSocket Server   │  │
│  │  (pylsl)   │  │  (UDP)     │  │   (broadcast)        │  │
│  └─────┬──────┘  └─────┬──────┘  └──────────┬───────────┘  │
│        │               │                    │              │
│        └───────────────┴────────────────────┘              │
│                         ↓ JSON                             │
└─────────────────────────────────────────────────────────────┘
                         │
          ┌──────────────┼──────────────┐
          ↓              ↓              ↓
    [Dashboard]   [Visualizer]   [Any WS client]
      :5173          :8080        ws://localhost:8081
```

---

## TouchDesigner / OSC Integration

If you prefer OSC over WebSocket, use the **OSC Splitter** to fan-out UDP packets:

```bash
python apps/cli/src/tools/osc-splitter.py \
  --listen-port 7002 \
  --forward 127.0.0.1:7000 127.0.0.1:7003
```

| Port | Consumer |
|------|----------|
| 7002 | Source (bandpower OSC from CLI) |
| 7000 | `osc-bridge.py` → WebSocket for browser visualizer |
| 7003 | TouchDesigner OSC In CHOP |

**TD Channel naming:** `/neiry/df3461/alpha` → channel `neiry_df3461_alpha`

---

## Agent Checklist

When writing a new client agent:

1. **Connect** to `ws://localhost:8081`
2. **Wait** for `device.info` to learn active device IDs
3. **Listen** for `device.eeg` (raw) and either **`td.frame.v1`** (if Gateway runs with `GATEWAY_V2_FRAME_MODE=true`) or legacy **`dsp.bandpower`** / **`sync.matrix`**
4. **Handle** UI status from **`td.frame.v1.statusDelta`** in frame mode, or from `device.battery` / `device.state` in legacy mode
5. **Send** `{"type":"command","action":"...","deviceId":"..."}` if control needed
6. **Parse** `command.ack` to confirm actions

---

## Changelog

| Date | Change |
|------|--------|
| 2026-05-03 | **G-D (Dashboard v3):** scoped commands (`scope`/`action`/…); DSP OSC JSON `/neiry/{id}/*.v1` + `/neiry/session.v1` + `/neiry/calibration/{label}.v1` → Gateway WS `device.*.v1`, `session.status.v1`, `calibration.status.v1`; **P0** `session.status.v1` + `system.reboot.status.v1`, **P2** other v1 + `sync.matrix.v1` (~5 Hz from pair cache). Relay: DSP HTTP :8082, bridge `POST /reboot`, CLI `disconnect_all` / `ble_rescan`. Runbook [`dashboard-v3.md`](../ops/dashboard-v3.md); smokes `smoke_command_relay.mjs`, `smoke_dashboard_v3_protocol.mjs`; gate [`g-d-dashboard-gate.ps1`](../../scripts/g-d-dashboard-gate.ps1). |
| 2026-05-03 | **G-C.5:** `GATEWAY_AUTO_DEGRADE`; `gateway.health.v1.degradation`; `GatewayDegradationController` (3-tick enter / 5-tick exit); `FrameClock.setRateHz`; assembler sync band reduction; `setGc55TransportDegraded`. |
| 2026-05-03 | **G-C:** `gateway.health.v1` 1 Hz WS P0 broadcast + `var/logs/gateway/run-<iso>.jsonl` JSONL append; envs `GATEWAY_HEALTH_INTERVAL_MS` / `GATEWAY_HEALTH_LOG_DIR` / `GATEWAY_SKIP_HEALTH`; runbook [`g-c-observability.md`](../ops/g-c-observability.md). |
| 2026-05-04 | **`gateway.health.v1`:** `osc` ingress stats; `espNodes[]` extended with firmware / `bridgeReady` / edge registry / `packets` (fleet `/health` + bridge `/health`). |
| 2026-05-03 | **G-B:** WS P0/P1/P2 outbound lanes + optional DSP `/neiry/compact/v1` JSON ingress (`GATEWAY_OSC_COMPACT_MODE` / `osc.compact_gateway`). |
| 2026-05-03 | **G-A.5:** per-client WS queue; latest-only `td.frame.v1`; 4 MiB `bufferedAmount` soft cap. |
| 2026-05-03 | **G-A:** `td.frame.v1` + env `GATEWAY_V2_FRAME_MODE` / `GATEWAY_FRAME_RATE_HZ`; legacy `dsp.bandpower` / `sync.matrix` suppressed on WS when frame mode is on. Runbook: [`g-a-frame-pipeline.md`](../ops/g-a-frame-pipeline.md). |
| 2026-05-04 | **Phase 1:** `td.frame.v1.statusDelta` extended with `rssi` and `packetLossPercent`. `device.state.rssi` now implemented. |
