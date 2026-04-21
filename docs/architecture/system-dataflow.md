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

## Notes

- Gateway ingress must tolerate RF-noisy environments.
- Session manager enforces reconnect policies and client quotas.
- Feedback engine should support degraded modes when signal quality drops.

When perception, media, and effects services exist, extend this diagram with their producers/consumers and link message types to `libs/contracts/`. Layout reference: [monorepo-layout.md](monorepo-layout.md).

