# Audit loop — production readiness

The auxiliary auditor lives in [`audit/`](../../audit/) and is invoked via:

```powershell
pwsh -NoProfile -File .\scripts\audit.ps1
```

Fast static-only pass (no headless stack):

```powershell
pwsh -NoProfile -File .\scripts\audit.ps1 -StaticOnly
```

Lab hardware gates (E0/E1) after the live stack:

```powershell
pwsh -NoProfile -File .\scripts\audit.ps1 -Hardware
```

## What gets written

Each run creates `var/audit/run-<iso>/` (under the repo `var/` tree, gitignored):

| File | Purpose |
|------|---------|
| `issues.jsonl` | One JSON object per line — stable `id`, `severity`, `file`, `message`, `suggestedFix`, … |
| `summary.md` | Human-readable report, TOP-5 fixes, diff vs previous run |
| `report.json` | Machine-readable timings + module exit codes |
| `raw/*.log` | Raw stdout/stderr from external tools |

## Iteration loop (3 steps)

1. **Run** `.\scripts\audit.ps1` (or `-StaticOnly` between quick fixes).
2. **Open** `var/audit/run-…/summary.md` and fix **blocker** and **major** rows first (then minors).
3. **Re-run** — the summary header lists **Fixed / New / Unchanged** issue ids vs the previous run.

**Definition of done for a release candidate:** `0` blocker **and** `0` major in `issues.jsonl`.

## Copy-paste prompt for an IDE agent

```
Read var/audit/run-<latest>/summary.md and issues.jsonl.
Fix all blocker and major items (smallest diffs first), respecting AGENTS.md
and docs/ops/GOLDEN_RULES.md. Re-run: pwsh -NoProfile -File .\scripts\audit.ps1 -StaticOnly
then full pwsh -NoProfile -File .\scripts\audit.ps1 when static is clean.
Do not edit the audit tool sources unless the finding is a false positive —
then adjust the rule with a regression fixture under audit/test/fixtures/.
```

## Notes

- **PowerShell** — аудит запускает `powershellLint` (PSScriptAnalyzer через `scripts/ps-lint.ps1`). Нужен модуль на машине: см. [`docs/ops/powershell-lint.md`](powershell-lint.md).
- **D1 bundle-rate** (`smoke_d1_bundle_rate.py`) is intentionally **not** run inside the integrated live audit because it needs an exclusive UDP bind on the same port Gateway uses for OSC. Use `scripts/d0-dsp-engine-gate.ps1` for that measurement.
- **ESP32 E0/E1 gates** only run with `-Hardware` and require the lab edge stack.
- Live mode starts **mock LSL → DSP → Gateway → Vite preview**, runs **WS command probes** and **embedded Gateway smokes**, then tears everything down and frees ports **8081 / 8082 / 5173**.
