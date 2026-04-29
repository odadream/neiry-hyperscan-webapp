# Stage Network Degradation Runbook

## Context

High audience density and mixed radio usage can cause unstable connectivity.

## Symptoms

- reconnect spikes
- packet loss increase
- delayed or jittery feedback updates
- synchronous reconnects on multiple devices (single adapter bottleneck)

## Immediate Actions

1. Enable reduced-bandwidth mode for non-critical telemetry.
2. Increase gateway reconnect backoff window.
3. Reduce broadcast update frequency for stage clients.
4. Prioritize critical control channels over analytics channels.
5. **If using single BT adapter with 2+ devices:** consider reducing to 1 device or adding second adapter.

## Verification

- reconnect-rate returns toward baseline
- median end-to-end latency stabilizes
- feedback loop remains operational for active sessions
- all devices show green solid LED

## Known Limitations

- Windows BLE stack: Intel AX201 handles 2 devices with occasional reconnects; 3 devices unstable
- Realtek BT5.4 (0BDA:A728): Code 31 — DOA
- ASUS BT500: Code 31 on Windows 11 24H2
- Recommended: Intel built-in + one working USB dongle for 2+ device setups

---

*Updated: 2026-04-25*
