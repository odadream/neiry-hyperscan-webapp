# Fallback and Graceful Degradation

## Priority Levels

1. Safety and control signals
2. Core feedback loop
3. Analytics and secondary streams

## Fallback Modes

- `mode_a`: full operation
- `mode_b`: reduced telemetry payloads
- `mode_c`: control-only traffic with buffered feedback updates

## Trigger Conditions

- sustained packet loss above threshold
- reconnect-rate above threshold
- processing latency above threshold
- device battery below critical level
- BLE connection drop on one of multiple devices

## Recovery

Return to a higher mode only after a stable window of metrics.

## CLI Implementation

The CLI already implements graceful degradation for multi-device sessions:

- When one device drops, others continue streaming
- `ConnectionWatchdog` monitors each device independently
- `ConnectionOrchestrator` manages reconnect attempts per device
- CSV and LSL output continue for remaining devices

**Config location:** `packages/neiry-ble-core/src/config.ts`
- `watchdogTimeout`: 10000 ms (default), increased to 60000 ms for multi-device
- `connectMaxRetries`: 3
- `interDeviceDelay`: 2500 ms

---

*Updated: 2026-04-25*
