# Deprecated Scripts

These scripts have been moved to `scripts/legacy/` because they are broken,
outdated, or fully superseded by newer alternatives.

> **Do not use these for normal operation.** They are kept for reference only.

| Script | Reason | Use Instead |
|--------|--------|-------------|
| `pipeline-launcher.py` | Broken paths (`apps/cli/src/index.ts` moved to `core/`), legacy Python modules (`lsl-bandpower-osc.py`, `lsl-intersync-osc.py`) relocated to `apps/cli/src/legacy/` | `.\scripts\start-services.ps1` |
| `start-real.ps1` | Depends on deprecated `pipeline-launcher.py`; uses incorrect CLI path | `.\scripts\start-services.ps1` |
| `start-dashboard-v2.ps1` | Functionality fully covered by `start-services.ps1` | `.\scripts\start-services.ps1` |

## Current Recommended Stack

```powershell
# Start all services
.\scripts\start-services.ps1

# With cleanup of stale processes
.\scripts\start-services.ps1 -KillStale

# With TouchDesigner OSC feed
.\scripts\start-services.ps1 -TouchDesigner

# Stop all services
.\scripts\stop-services.ps1
# Force kill if something is stuck
.\scripts\stop-services.ps1 -Force
```
