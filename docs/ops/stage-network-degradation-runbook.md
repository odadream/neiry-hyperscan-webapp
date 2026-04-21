# Stage Network Degradation Runbook

## Context

High audience density and mixed radio usage can cause unstable connectivity.

## Symptoms

- reconnect spikes
- packet loss increase
- delayed or jittery feedback updates

## Immediate Actions

1. Enable reduced-bandwidth mode for non-critical telemetry.
2. Increase gateway reconnect backoff window.
3. Reduce broadcast update frequency for stage clients.
4. Prioritize critical control channels over analytics channels.

## Verification

- reconnect-rate returns toward baseline
- median end-to-end latency stabilizes
- feedback loop remains operational for active sessions

