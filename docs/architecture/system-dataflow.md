# System Dataflow

```mermaid
flowchart LR
  neiryDevices[NeiryDevices] --> gatewayIngress[GatewayIngress]
  gatewayIngress --> sessionManager[SessionManager]
  sessionManager --> streamProcessor[StreamProcessor]
  streamProcessor --> feedbackEngine[FeedbackEngine]
  feedbackEngine --> stageOutputs[StageOutputs]
  streamProcessor --> metricsPipeline[MetricsPipeline]
  metricsPipeline --> observability[ObservabilityStack]
```

## Current Implementation (CLI Pipeline)

```
[Headband Pro] --BLE--> [CLI/core/index.ts] --JSON--> [lsl-bridge.py] --LSL-->
                                                                         │
                    ┌────────────────────────────────────────────────────┼────┐
                    ▼                                                    ▼    ▼
            [lsl-bandpower-osc.py]                            [lsl-intersync-osc.py]
                    │                                                    │
                    └────────────────────┬───────────────────────────────┘
                                         ▼
                                   [OSC UDP 7002]
                                         │
                    ┌────────────────────┼────────────────────┐
                    ▼                    ▼                    ▼
            [osc-bridge.py]      [TouchDesigner]       [osc-splitter.py]
            (WS :8080)            (OSC In CHOP)         (fan-out)
                    │                                      │
                    ▼                                      ▼
            [Browser/visualizer]                   [other consumers]
```

## Notes

- Gateway ingress must tolerate RF-noisy environments.
- Session manager enforces reconnect policies and client quotas.
- Feedback engine should support degraded modes when signal quality drops.
- **LSL Discovery on Windows**: NEVER run two liblsl-using processes from the same Python parent. Use `Start-Process -NoNewWindow` for independent process trees.
- **BLE Process Management**: Only one CLI instance can hold BLE connections at a time. Use `--status` to check, `--kill-stale` to clean up, `--release` for SDK handover.

When perception, media, and effects services exist, extend this diagram with their producers/consumers and link message types to `libs/contracts/`. Layout reference: [monorepo-layout.md](monorepo-layout.md).

---

*Updated: 2026-04-25*
