# Dashboard v3 — rollout & operations (G-D)

## Feature flags

All switches live in `apps/dashboard/src/lib/features.ts` (`FEATURES` object).

| Flag | Purpose |
|------|---------|
| `dashboardV3` | Master: v3 shell (TopBar, 12-card grid, drawer Sidebar). |
| `syncGraphV3` | Cytoscape sync graph vs legacy `SyncHeatmap`. |
| `qualityUI` | `ChannelQualityBars` + `device.quality.v1`. |
| `artifactDetection` | `ArtifactStrip` + `device.artifacts.v1`. |
| `calibrationPanel` | Calibrate button + `CalibrationPanel` + `calibration.status.v1`. |
| `impedanceUI` | Validate + `ImpedanceModal` + `device.impedance.v1`. |
| `bipolarMode` | BIP/MON toggle → DSP `/api/bipolar/{label}`. |
| `sessionRecorder` | `RecordingPanel` + `session.status.v1`. |
| `globalControls` | `GlobalControlsBar` (scoped commands). |
| `systemReboot` | Reboot All + confirm + `system.reboot.status.v1` stream. |

All flags default to **`false`** so the legacy dashboard layout stays the default. For a full v3 lab build, set every flag in this table to **`true`** (or flip only the subsets you need).

## Environment

| Component | Variable | Notes |
|-----------|----------|--------|
| DSP control | `DSP_CONTROL_PORT` (default `8082`), `DSP_SKIP_CONTROL_SERVER` | aioHTTP session/calibration/bipolar. |
| Gateway → DSP | `DSP_CONTROL_URL` or `DSP_CONTROL_PORT` | Used by `CommandExecutor` relay. |
| System reboot bridges | `SYSTEM_REBOOT_BRIDGE_URLS` | Comma-separated full URLs, e.g. `http://127.0.0.1:18777/reboot`. Default: `http://127.0.0.1:${ESP32_CONTROL_PORT}/reboot` (`ESP32_CONTROL_PORT` default `18777`). |

## Smoke tests

```bash
# Gateway must be running on 8081; optional DSP for v1 traffic
node apps/gateway/tests/smoke_command_relay.mjs
node apps/gateway/tests/smoke_dashboard_v3_protocol.mjs
```

```powershell
pwsh -NoProfile -File .\scripts\g-d-dashboard-gate.ps1
pwsh -NoProfile -File .\scripts\g-d-dashboard-gate.ps1 -Smoke
```

## Troubleshooting

### Sync graph empty / flat

- Confirm DSP emits sync data (compact OSC or `/neiry/sync/...`); Gateway mirrors pairs into `sync.matrix.v1` at ~5 Hz when pairs exist.
- Open browser devtools → WS: look for `sync.matrix.v1` and `td.frame.v1`.

### Recording does not start

- DSP `control_server` must listen on `8082` (`aiohttp`).
- Gateway relay: watch `command.ack` for `session.start` / `session.stop`.

### ESP32 does not reboot

- Bridge must expose control server (default `127.0.0.1:18777`) with `POST /reboot`.
- TCP relay / `serialport`: DTR pulse only works on real serial; TCP-only bridges may log a failure (non-fatal for the rest of the sequence).

### Calibration modal stuck

- Close dialog manually; state clears when `calibration.status.v1` goes terminal (`done` / `failed`) or user dismisses.
- HTTP `POST /api/calibration/start` requires a known `deviceId` (MAC or pipeline label resolvable by DSP).
