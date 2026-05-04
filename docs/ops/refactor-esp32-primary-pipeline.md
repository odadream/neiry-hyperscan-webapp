# Runbook: ESP32 as primary ingress + dashboard fleet control

Lab refactor (2026-05) so **ESP32 multi-bridge fleet** is the default data path and **Windows CLI BLE** is opt-in. Prevents duplicate ingress (CLI + ESP) from fighting over the same MACs in Gateway `Unifier` (phantom “extra” streaming devices in the dashboard).

**Питание и порядок включения/выключения железа и софта** (холодный старт, полное гашение до USB и shutdown ПК): [`system-cold-start-shutdown.md`](system-cold-start-shutdown.md) (сценарии **Production** / **Debug**). Сквозной лог цикла: [`cycle-logging.md`](cycle-logging.md).

## What changed (summary)

| Area | Change |
|------|--------|
| `scripts/start-services.ps1` | Default: Gateway + Dashboard + **ESP orchestrator**. **`-WithCli`** adds CLI. **`-NoEsp`** skips fleet (e.g. audit). **`-ResolveEsp`** refreshes `var/temp/esp32-modules.json`. |
| `scripts/esp32-bridge-start.ps1` | Documented as **single-bridge debug**; production path is orchestrator via `start-services.ps1`. |
| `scripts/stop-services.ps1` | Stops **Neiry ESP Fleet** window title (orchestrator). |
| `apps/esp32-bridge` → Gateway | `esp32.event` wraps payload with **`moduleId`**. |
| Gateway `Unifier` | **`source`** (`esp32` \| `cli` \| `osc`) + **`moduleId`** on device state; **ESP wins** over CLI for `connectionState` when both report the same MAC. |
| Gateway `CommandExecutor` | **`scope: fleet`**: `fleet.start`, `fleet.stop`, `fleet.reboot_module` (orchestrator spawn, fleet `/shutdown`, per-bridge `/reboot`). |
| Dashboard | **`commandStore`** + **`dispatchCommand`** in `useGateway`; **`command.ack`** clears pending (15s timeout). **System Status** → ESP Fleet: Start/Stop, per-module Reboot, “devices on this edge”. **Device cards** → monospace **edge badge** (`moduleId`). **Global controls** → spinners while pending. |
| Health | `gateway.health.v1.espNodes[]` includes **`controlPort`** per module. |

## Operator checklist

1. **Profile:** `var/temp/esp32-modules.json` present or run `.\scripts\start-services.ps1 -ResolveEsp` once.
2. **Start:** `.\scripts\start-services.ps1 -KillStale` (add **`-WithDsp`** if needed). Do **not** run legacy “CLI + ESP” unless debugging — use **`-WithCli`** intentionally.
3. **Dashboard:** confirm `gateway.health.v1` shows `espNodes`; device cards show **`E1`/`E2`/…** when bound.
4. **Fleet actions:** Start/Stop fleet and Reboot from **System Status**; wait for spinner to clear or read `command.ack` / inline timeout hint (15s).

## Rollback

### Minimal (launcher only)

Restore previous launcher behaviour from the baseline branch:

```powershell
git checkout feat/dashboard-v3 -- scripts/start-services.ps1 scripts/stop-services.ps1
```

Then re-run your usual CLI-first stack if required.

### Full revert (this refactor’s commits)

Identify commits on `refactor/esp32-primary-pipeline` (or `main` after merge), then revert newest-first:

```powershell
git log --oneline -20
git revert <commit-sha>
```

Use **one revert per logical commit** if you need a surgical rollback (e.g. only dashboard UI).

### Data / runtime

- Fleet/orchestrator logs: `var/logs/fleet/` (if created).
- No schema migration; `device.state` simply omits `source`/`moduleId` on older gateways.

## Smoke / audit

```powershell
pwsh -NoProfile -File .\scripts\audit.ps1 -StaticOnly
node apps/gateway/tests/smoke_dashboard_v3_protocol.mjs
```

`smoke_dashboard_v3_protocol.mjs` sends **`fleet.stop`** with a correlation **`id`** and asserts a matching **`command.ack`** (success or error is OK; missing ack fails the smoke).

## References

- [`system-cold-start-shutdown.md`](system-cold-start-shutdown.md) — холодный старт и полное выключение (ПК, ESP, гарнитуры; Production / Debug).
- [`cycle-logging.md`](cycle-logging.md) — `NEIRY_RUN_ID`, `note.ps1`, `cycle-report.ps1`, `ui.event.v1`.
- [`dashboard-v3.md`](dashboard-v3.md) — feature flags + ESP Fleet panel.
- [`planned-architecture-master.md`](../architecture/planned-architecture-master.md) §3, §10.
- [`gateway-websocket-api.md`](../protocols/gateway-websocket-api.md) — `scope: fleet` matrix.
- [`AGENTS.md`](../../AGENTS.md) — Unified Launcher commands.
