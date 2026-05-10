# OSC API: Agent Object Binding (12 Devices)

> **Version:** 1.0.0  
> **Scope:** DSP/Gateway OSC ingress -> external binding agent -> target objects  
> **Goal:** Stable mapping of up to 12 EEG devices to arbitrary downstream objects (`objectId`)

---

## Purpose

This document defines the OSC contract for an external agent that:

1. receives neurometrics from 12 devices,
2. maintains `deviceId -> objectId` bindings,
3. emits transformed per-object values for render/control systems.

This API is transport-level and independent from dashboard internals.

---

## Transport

- Protocol: OSC 1.0 over UDP
- Recommended ingress source: DSP bundle stream via Gateway-compatible OSC addresses
- Recommended local deployment:
  - Ingress listen: `127.0.0.1:<agent_in_port>`
  - Egress publish: `127.0.0.1:<agent_out_port>`

---

## Device Identity

For 12-device operation, use deterministic slot labels:

- `deviceId = "1" .. "12"`

If upstream uses MAC/serial IDs, normalize to local slot IDs inside the agent before binding.

---

## Inbound Data Addresses (Agent Input)

### Bandpower

- Address: `/neiry/<deviceId>/<band>`
- `band`: `theta | alpha | beta | gamma`
- Args:
  - `float value` (`0..1` expected for relative bandpower)

Example:

- `/neiry/4/alpha 0.62`

### Device Status

- `/neiry/status/<deviceId>/connected` -> `float` (`0|1`)
- `/neiry/status/<deviceId>/streaming` -> `float` (`0|1`)
- `/neiry/status/<deviceId>/battery` -> `float` (`0..100`, optional)

### Pair Sync Metrics

- Address: `/neiry/sync/<pair>/<metric>/<band>`
- `pair`: `<deviceA>_<deviceB>` (sorted preferred, e.g. `1_2`)
- `metric`: `rhythm_match` (and optionally `plv`, `wpli`, `coherence`)
- `band`: `theta | alpha | beta | gamma`
- Args:
  - `float value` (`0..1`)

Example:

- `/neiry/sync/1_2/rhythm_match/alpha 0.84`

### Optional Group Aggregate

- Address: `/neiry/all/<band>`
- Args:
  - `float value`

---

## Binding Control Addresses (Agent Control Plane)

These addresses are consumed by the external agent to manage runtime bindings.

### Set/Upsert Binding

- Address: `/agent/bind/set`
- Args:
  1. `string deviceId`
  2. `string objectId`
  3. `float gain` (optional, default `1.0`)
  4. `float offset` (optional, default `0.0`)

### Remove Binding

- Address: `/agent/bind/remove`
- Args:
  1. `string deviceId`

### Enable/Disable Binding

- Address: `/agent/bind/enable`
- Args:
  1. `string deviceId`
  2. `int enabled` (`0|1`)

### Clear All Bindings

- Address: `/agent/bind/clear`
- Args: none

### List Bindings Request

- Address: `/agent/bind/list`
- Args: none

---

## Agent Outbound Addresses (Agent Output)

### Per-object Band Values

- Address: `/agent/state/<objectId>/<band>`
- Args:
  - `float value` (post-transform, recommended clamp `0..1`)

Example:

- `/agent/state/Sphere_04/alpha 0.744`

### Optional Per-object Sync Values

- Address: `/agent/state/<objectId>/sync/<metric>/<band>`
- Args:
  - `float value`

Use when object behavior depends on pairwise/group sync features.

### Ack / Error

- Address: `/agent/ack`
- Args:
  1. `string op`
  2. `int ok` (`0|1`)
  3. `string message`

### Health

- Address: `/agent/health`
- Args:
  1. `int connectedCount`
  2. `int streamingCount`
  3. `float uptimeSec`

---

## Canonical In-Memory State

Recommended internal structures:

```text
DeviceState {
  deviceId: string
  connected: bool
  streaming: bool
  battery?: float
  bands: { theta: float, alpha: float, beta: float, gamma: float }
  tsLastUpdateMs: int
}

Binding {
  deviceId: string
  objectId: string
  enabled: bool
  gain: float
  offset: float
}
```

---

## Value Processing Rules

To keep object motion stable:

1. Clamp inbound bandpower to valid range (`0..1` unless project-specific range is defined).
2. Apply EMA smoothing per `(deviceId, band)`:
   - `y = a*x + (1-a)*y_prev`, recommended `a = 0.2..0.4`.
3. Apply binding transform:
   - `out = clamp(gain * y + offset, 0, 1)`.
4. Staleness watchdog:
   - if no updates for device for `timeoutMs` (recommended `2000`), mark local streaming false and either:
     - emit `0`, or
     - hold last value (choose one policy and keep it consistent).

---

## 12-Device Operational Requirements

- Use fixed slots `1..12` for deterministic routing.
- Persist bindings to JSON (`var/` runtime path) for restart recovery.
- Reject unknown device IDs with `/agent/ack ... ok=0`.
- Log bind/unbind and timeout events.
- Keep OSC handlers non-blocking; avoid synchronous file I/O in hot path.

---

## Reference Flow

1. Agent receives `/neiry/4/alpha 0.62`.
2. Binding table contains `4 -> Sphere_04`, `gain=1.2`, `offset=0`.
3. Agent computes transformed value `0.744`.
4. Agent emits `/agent/state/Sphere_04/alpha 0.744`.

---

## Compatibility Notes

- Metric names in OSC should remain snake_case (`rhythm_match`).
- If upstream sends MAC IDs, map to slot labels before binding to avoid object remapping during cable/module swaps.
- This contract is compatible with current Gateway/DSP OSC paths used by `sync.matrix.v1` generation.

