#Requires -Version 7.2
<#
.SYNOPSIS
    E0 gate — automated LSL checks for one ESP32 module x three headbands.

.DESCRIPTION
    Implements the measurable part of roadmap E0 / esp32-roadmap G0:
    resolve Neiry LSL EEG streams and validate rate (~250 Hz), 4 channels,
    per stream for --Duration seconds.

    Preconditions (manual): firmware + bridge streaming from the ESP; three
    headsets connected and advertising. This script does NOT start the bridge.

.EXAMPLE
    pwsh -NoProfile -File .\scripts\e0-edge-gate.ps1 -Port COM4 -Duration 30 -MinStreams 3
#>
param(
    [string]$Port = 'COM4',
    [int]$Duration = 30,
    [int]$MinStreams = 3,
    [string]$NamePattern = $null,
    [int]$MaxGaps = 0,
    [switch]$StrictAmplitude,
    [switch]$SkipComGuard
)

$ErrorActionPreference = 'Stop'
$root = Resolve-Path (Join-Path $PSScriptRoot '..')
$guard = Join-Path $PSScriptRoot 'com-port-guard.ps1'
$validate = Join-Path $root 'apps\cli\src\tools\validation\validate-esp32-lsl.py'

if (-not (Test-Path $validate)) {
    Write-Error "validate-esp32-lsl.py not found: $validate"
}

if (-not $SkipComGuard) {
    if (-not (Test-Path $guard)) {
        Write-Error "com-port-guard.ps1 not found: $guard"
    }
    Write-Host "[E0] Running com-port-guard on $Port..." -ForegroundColor Cyan
    & pwsh -NoProfile -File $guard -Port $Port
    if ($LASTEXITCODE -ne 0) {
        Write-Error "com-port-guard failed (exit $LASTEXITCODE). Fix COM lock or pass -SkipComGuard."
    }
}

$args = @(
    $validate,
    '--duration', "$Duration",
    '--min-streams', "$MinStreams"
)
if ($NamePattern) {
    $args += @('--name-pattern', $NamePattern)
}
if ($MaxGaps -gt 0) {
    $args += @('--max-gaps', "$MaxGaps")
}
if ($StrictAmplitude) {
    $args += @('--strict-amplitude')
}

Write-Host "[E0] python validate-esp32-lsl.py (min-streams=$MinStreams, duration=${Duration}s)..." -ForegroundColor Cyan
$valDir = Join-Path $root 'apps\cli\src\tools\validation'
Push-Location $valDir
try {
    & python @args
    exit $LASTEXITCODE
} finally {
    Pop-Location
}
