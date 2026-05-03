# G-A — Frame pipeline (`td.frame.v1`) + Bridge reconnect

Runbook for Gateway **frame mode**, smoke gate, and **esp32-bridge → Gateway** reconnect behavior (Phase A in [`gateway-v2-tech-design.md`](../architecture/gateway-v2-tech-design.md)).

## G-A.5 — WebSocket outbound queue (2026-05-03)

Gateway `GatewayWebSocketServer` (`apps/gateway/src/websocket-server.ts`) no longer calls `ws.send()` synchronously from `broadcast()` for every client on the hot path:

- **`td.frame.v1`:** at most one pending serialized frame per client; each new frame **replaces** the previous if it was not flushed yet (latest-only).
- **All other JSON messages:** queued per client (FIFO, max **512**); if the client is slow, **oldest** non-frame messages are dropped first.
- **Backpressure:** draining stops when `ws.bufferedAmount` exceeds **75%** of **4 MiB** per socket; drain resumes on the next `setImmediate` tick when the kernel buffer drains.

No env flag: behavior is always on. TouchDesigner / Dashboard clients should consume the socket regularly; under overload they still receive the freshest `td.frame.v1` when in frame mode.

## Environment

| Variable | Default | Purpose |
|----------|---------|---------|
| `GATEWAY_V2_FRAME_MODE` | `false` in code; **`true`** when launched via [`scripts/start-services.ps1`](../../scripts/start-services.ps1) (unless `-LegacyFrameMode`) | Emit `td.frame.v1`; suppress WS `dsp.bandpower` / `sync.matrix` |
| `GATEWAY_FRAME_RATE_HZ` | `30` | `FrameClock` tick rate; `td.frame.v1.fpsTarget` |
| `GATEWAY_SKIP_LSL` | unset | Set to `true` in headless smoke to avoid pylsl multicast contention on the same host |
| `GATEWAY_SKIP_SYSTEM_MONITOR` | unset | Set to `true` in smoke to avoid periodic `execSync`/HTTP load starving the event loop |

`scripts/g-a-frame-gate.ps1` sets **`GATEWAY_SKIP_LSL`** and **`GATEWAY_SKIP_SYSTEM_MONITOR`** for the child Gateway so **~30 Hz** `td.frame.v1` is measurable on a single machine. Full `start-services` keeps LSL + system monitor enabled for production-style runs.

## Smoke and gate

```powershell
# Automated: mock LSL → DSP → Gateway (frame mode) → WS smoke
pwsh -NoProfile -File .\scripts\g-a-frame-gate.ps1 -Duration 30

# Manual smoke (Gateway already running, frame mode on)
node apps/gateway/tests/smoke_ga_frame.mjs --duration 10 --min-rate 25 --min-devices 4
```

Smoke behavior:

- Measurement window opens **after the first `td.frame.v1`** plus `--warmup` (default 0 s), then runs for `--duration` seconds. This avoids counting idle time before bandpower exists.
- Fails if `frameId` is not monotonic, payload shape is invalid, `min-rate` is not met, or legacy `dsp.bandpower` / `sync.matrix` appear when `--allow-legacy` is off.

## esp32-bridge / Gateway reconnect

`apps/esp32-bridge/src/transport/gateway-client.ts` uses exponential backoff: initial **500 ms**, ×2 per failure, cap **30 s**, **±20% jitter**. After intentional `close()`, reconnect counter resets.

**Observability:** HTTP **`GET /health`** on the bridge includes `gateway: { state, reconnectAttempts, url }` (`state`: `connecting` | `open` | `closed`).

If reconnect “does not work”, check:

1. Gateway is listening on the URL the bridge uses (`GATEWAY_WS_URL` or default).
2. `/health.gateway.state` transitions `closed → connecting → open` within cap + jitter (**≤ ~36 s** worst case).
3. Bridge logs for `[gateway-client]` state lines.

## Troubleshooting

| Symptom | Likely cause | Action |
|---------|----------------|--------|
| Dashboard bandpower/sync empty | Gateway without frame mode, but Dashboard expects `td.frame.v1` | Set `GATEWAY_V2_FRAME_MODE=true` (default in `start-services.ps1`) or use `-LegacyFrameMode` only with a legacy dashboard build |
| TouchDesigner patch sees no `dsp.bandpower` on WS | Frame mode on (clean cut) | Point TD at OSC **7002** per-message path, or consume `td.frame.v1` from WS, or run Gateway with `GATEWAY_V2_FRAME_MODE=false` |
| Smoke `rate < min-rate` on dev box | LSL + Gateway + Python in one process tree starving Node | Use `g-a-frame-gate.ps1` (sets skip flags) or set `GATEWAY_SKIP_LSL` / `GATEWAY_SKIP_SYSTEM_MONITOR` for the test Gateway only |
| No `td.frame.v1` for several seconds | No bandpower yet (no OSC / no devices) | Ensure DSP is sending bundles to `GATEWAY_OSC_PORT` (default 7000); wait until at least one device has bandpower |
| Bridge stuck `gateway.state=closed` | Wrong URL, firewall, or Gateway down | Fix URL; start Gateway; watch backoff logs |

## References

- WebSocket contract: [`gateway-websocket-api.md`](../protocols/gateway-websocket-api.md)
- Design: [`gateway-v2-tech-design.md`](../architecture/gateway-v2-tech-design.md) §Output contracts, Phase A
- Master plan row: [`planned-architecture-master.md`](../architecture/planned-architecture-master.md) §6.2 **G-A**
