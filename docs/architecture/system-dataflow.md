# System Dataflow

**Планируемая архитектура и порядок внедрения (master):** [planned-architecture-master.md](planned-architecture-master.md).

**Спектакль (live, целевой контур):** см. [spectacle-target-architecture.md](spectacle-target-architecture.md) — канонический путь ingestion и роли узлов.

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

## Current lab implementation (ESP-primary)

```
[Headband Pro] --BLE--> [ESP32-C5 firmware] --USB--> [esp32-bridge] --LSL-->
        [dsp-engine] --OSC :7000--> [Gateway WS :8081] --> [Dashboard / TouchDesigner]
```

См. единый операторский план: [`../ops/lab-pipeline-runbook.md`](../ops/lab-pipeline-runbook.md). Детали дорожной карты: [`planned-architecture-master.md`](planned-architecture-master.md).

## Legacy CLI pipeline (historical, до ESP / Gateway / dsp-engine)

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

Скрипты `lsl-*.py` в `apps/cli/src/legacy/`; `osc-bridge.py` — визуализатор, не текущий Gateway.

## Notes

- Gateway ingress must tolerate RF-noisy environments.
- Session manager enforces reconnect policies and client quotas.
- Feedback engine should support degraded modes when signal quality drops.
- **LSL Discovery on Windows**: NEVER run two liblsl-using processes from the same Python parent. Use `Start-Process -NoNewWindow` for independent process trees.
- **BLE Process Management**: Only one CLI instance can hold BLE connections at a time. Use `--status` to check, `--kill-stale` to clean up, `--release` for SDK handover.

When perception, media, and effects services exist, extend this diagram with their producers/consumers and link message types to `libs/contracts/`. Layout reference: [monorepo-layout.md](monorepo-layout.md).

---

*Updated: 2026-05-06*
