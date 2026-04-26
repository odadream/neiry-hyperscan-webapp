# Gateway WebSocket API

> **Version:** 1.0.0  
> **Endpoint:** `ws://localhost:8081` (default, configurable via `GATEWAY_WS_PORT`)  
> **Protocol:** JSON over WebSocket  
> **Broadcast model:** Gateway pushes messages to all connected clients. No subscription required.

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
| `rssi` | number \| null | Signal strength (not yet implemented) |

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

## Outbound Messages (Client → Gateway)

The client can send commands to control devices. Gateway forwards them to the CLI process via IPC.

### Command message

```json
{
  "type": "command",
  "action": "connect",
  "deviceId": "fc:e3:27:df:34:61"
}
```

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `type` | string | yes | Must be `"command"` |
| `action` | string | yes | `connect`, `disconnect`, `start`, `stop` |
| `deviceId` | string | yes* | Device MAC (*required for per-device actions) |

**Per-device actions:** `connect`, `disconnect`, `start`, `stop`  
**Global actions (no `deviceId`):** `start_all`, `stop_all`, `scan`, `release`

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
3. **Listen** for `device.eeg` (raw) or `dsp.bandpower` (processed)
4. **Handle** `device.battery` and `device.state` for UI status
5. **Send** `{"type":"command","action":"...","deviceId":"..."}` if control needed
6. **Parse** `command.ack` to confirm actions

---

## Changelog

| Date | Change |
|------|--------|
| 2026-04-26 | Initial API docs. Color labels changed to numbers (`1`, `2`, `3`). Scan fix allows stable 3-device discovery. |
