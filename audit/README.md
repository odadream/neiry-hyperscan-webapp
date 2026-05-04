# @neiry/audit — production-readiness auditor

Single-command audit that runs static checks, contract symmetry, plan
compliance and (by default) a headless live stack probe with mock DSP. No
BLE / ESP / lab hardware required for the default mode.

## Quick start

```powershell
# default = static + live (no hardware)
pwsh -NoProfile -File ..\scripts\audit.ps1

# fast pass between fixes
pwsh -NoProfile -File ..\scripts\audit.ps1 -StaticOnly

# full lab gate (also runs E0/E1 hardware gates)
pwsh -NoProfile -File ..\scripts\audit.ps1 -Hardware

# single module (debug)
pwsh -NoProfile -File ..\scripts\audit.ps1 -Module contracts
```

Artifacts land under `var/audit/run-<iso>/`:

- `issues.jsonl` — one normalised issue per line
- `summary.md`   — human-readable report with TOP-5 fixes and run diff
- `report.json`  — full structured report
- `raw/<module>.log` — original stdout/stderr per module

The iteration loop is documented in `docs/ops/audit-loop.md`.

## Design

Each check module is a self-contained TypeScript module under
`src/checks/`. Modules emit `Issue` records to a shared `IssueWriter` and
return a `ModuleResult`. The orchestrator `src/runner.ts` runs them in a
defined order (some in parallel), writes output and computes a diff
versus the previous run.

Severity levels:

- `blocker` — system cannot run / contract broken / build fails
- `major`   — feature broken at runtime, silent UI, plan-of-record violated
- `minor`   — dead code / dead branch / cosmetic violation
- `info`    — informational, e.g. missing optional gate script

Issue ids are stable strings (`INV-hardcoded-path`, `CON-cmd-no-handler`,
…) so the diff between runs is meaningful.
