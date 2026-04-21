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

## Recovery

Return to a higher mode only after a stable window of metrics.

