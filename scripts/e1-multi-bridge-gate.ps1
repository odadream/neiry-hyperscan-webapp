#Requires -Version 7.2
<#
.SYNOPSIS
    E1 gate — fleet /health then LSL stream count validation (multi-module).

.DESCRIPTION
    1) GET fleet aggregated health (default http://127.0.0.1:18888/health).
    2) Run validate-esp32-lsl.py with --min-streams (default 6 = 2 modules x 3).

    Set GATEWAY_FLEET_CONTROL_URL to match orchestrator -FleetPort if non-default.

.EXAMPLE
    pwsh -NoProfile -File .\scripts\e1-multi-bridge-gate.ps1 -MinLslStreams 6 -Duration 30

.EXAMPLE
    pwsh -NoProfile -File .\scripts\e1-multi-bridge-gate.ps1 -FleetUrl http://127.0.0.1:18890 -SkipLsl
#>
param(
    [string]$FleetUrl = 'http://127.0.0.1:18888',
    [int]$MinLslStreams = 6,
    [int]$Duration = 30,
    [string]$NamePattern = 'Neiry-E',
    [switch]$SkipLsl
)

$ErrorActionPreference = 'Stop'
if ($env:GATEWAY_FLEET_CONTROL_URL) {
    $FleetUrl = $env:GATEWAY_FLEET_CONTROL_URL.TrimEnd('/')
}

$root = Resolve-Path (Join-Path $PSScriptRoot '..')
$validate = Join-Path $root 'apps\cli\src\tools\validation\validate-esp32-lsl.py'
if (-not (Test-Path $validate)) {
    Write-Error "validate-esp32-lsl.py not found: $validate"
}

$healthUrl = "$FleetUrl/health"
Write-Host "[E1] GET $healthUrl ..." -ForegroundColor Cyan
try {
    $fleet = Invoke-RestMethod -Uri $healthUrl -TimeoutSec 5
    if (-not $fleet.ok) {
        Write-Warning "[E1] Fleet reports ok=false (modules may be degraded)."
        if ($SkipLsl) {
            Write-Host ($fleet | ConvertTo-Json -Depth 5 -Compress)
            exit 1
        }
        Write-Warning '[E1] Continuing to LSL check...'
    }
    Write-Host ($fleet | ConvertTo-Json -Depth 5 -Compress)
} catch {
    Write-Error "[E1] Fleet health unreachable: $_`nStart esp32-multi-bridge-orchestrator.ps1 first (or set GATEWAY_FLEET_CONTROL_URL)."
}

if ($SkipLsl) {
    Write-Host '[E1] -SkipLsl: fleet ok, LSL validation skipped.' -ForegroundColor Green
    exit 0
}

$args = @(
    $validate,
    '--duration', "$Duration",
    '--min-streams', "$MinLslStreams"
)
if ($NamePattern) {
    $args += @('--name-pattern', $NamePattern)
}

Write-Host "[E1] python validate-esp32-lsl.py (min-streams=$MinLslStreams)..." -ForegroundColor Cyan
$valDir = Join-Path $root 'apps\cli\src\tools\validation'
Push-Location $valDir
try {
    & python @args
    exit $LASTEXITCODE
} finally {
    Pop-Location
}
