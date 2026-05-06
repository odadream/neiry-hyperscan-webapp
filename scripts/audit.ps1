#Requires -Version 7.0
<#
.SYNOPSIS
  Production-readiness audit (static + optional headless live stack).

.DESCRIPTION
  Runs the TypeScript orchestrator in audit/src/runner.ts which writes:
    var/audit/run-<iso>/issues.jsonl
    var/audit/run-<iso>/summary.md
    var/audit/run-<iso>/report.json

  -StaticOnly   Skip headless Gateway/DSP/Vite stack and embedded smokes.
  -Hardware     After the live stack, also runs E0/E1 lab gate scripts (needs devices/COM).
  -Module <n>   Run one module: invariants, typecheck, lint, powershellLint, build,
                 contracts, plan, services, smoke, hardwareGates.
  -OpenSummary  Open summary.md in the default editor after the run.

.EXAMPLE
  pwsh -NoProfile -File .\scripts\audit.ps1
  pwsh -NoProfile -File .\scripts\audit.ps1 -StaticOnly
  pwsh -NoProfile -File .\scripts\audit.ps1 -Hardware
#>
param(
    [switch]$StaticOnly,
    [switch]$Hardware,
    [string]$Module,
    [switch]$OpenSummary
)

$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path

function Stop-AuditPorts {
    foreach ($port in @(8081, 8082, 5173)) {
        try {
            Get-NetTCPConnection -LocalPort $port -ErrorAction SilentlyContinue |
                ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }
        } catch { }
    }
    Start-Sleep -Milliseconds 400
}

Stop-AuditPorts

$mode = '--live'
if ($StaticOnly) { $mode = '--static' }
elseif ($Hardware) { $mode = '--hardware' }

$runner = Join-Path $root 'audit\src\runner.ts'
$tsxArgs = @($runner, $mode)
if ($Module) {
    $tsxArgs += @('--module', $Module)
}

Push-Location (Join-Path $root 'audit')
$exit = 1
try {
    npm install 2>$null | Out-Null
    npx tsx @tsxArgs
    $exit = $LASTEXITCODE
} finally {
    Pop-Location
    Stop-AuditPorts
}

$latest = Get-ChildItem -Path (Join-Path $root 'var\audit') -Directory -Filter 'run-*' -ErrorAction SilentlyContinue |
    Sort-Object Name -Descending |
    Select-Object -First 1
if ($OpenSummary -and $latest) {
    $sum = Join-Path $latest.FullName 'summary.md'
    if (Test-Path $sum) { Invoke-Item $sum }
}

exit $exit
