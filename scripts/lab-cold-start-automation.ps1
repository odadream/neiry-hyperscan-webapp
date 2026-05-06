#Requires -Version 7.2
<#
.SYNOPSIS
    Lab automation: BLE advertisement preflight, COM→E* resolve, headset MAC partition, then start-services.

.DESCRIPTION
    Replaces the long manual checklist in docs/ops/system-cold-start-shutdown.md for the common
    case: all ESP32 edges registered, headsets 4–7 in devices.ts, Windows host with BLE + USB.

    Steps:
      1) python scripts/scan-and-register-devices.py --expect-colors … (optional, default 4,5,6,7)
      2) scripts/resolve-esp32-modules.ps1 (optional -ResolveEsp or when profile missing — start-services also resolves)
      3) scripts/merge-esp32-target-partition.ps1
      4) scripts/start-services.ps1 (forwards -KillStale, -NoCycle, -NewCycle, -WithDsp, -NoEsp, etc.)

    Operator must still power on headsets (BLE ads) and plug ESP USB before step 1.

.PARAMETER SkipBlePreflight
    Skip the BLE scan gate (not recommended on real hardware).

.PARAMETER ExpectColors
    Comma-separated labels matching devices.ts color field (default: 4,5,6,7).

.PARAMETER ScanTimeoutSec
    BLE scan duration for preflight (default: 12).

.PARAMETER SkipPartition
    Do not merge esp32-lab-headset-partition.json into the profile.

.PARAMETER PartitionPath
    Override path to partition JSON.

.PARAMETER PreflightOnly
    Stop after BLE gate (unless -SkipBlePreflight), COM→E* resolve, and headset partition merge.
    Does not start Gateway/Dashboard/orchestrator — use for a one-shot debug check before a heavy run.

.EXAMPLE
    pwsh -NoProfile -File .\scripts\lab-cold-start-automation.ps1 -KillStale

.EXAMPLE
    pwsh -NoProfile -File .\scripts\lab-cold-start-automation.ps1 -KillStale -NoCycle

.EXAMPLE
    # Debug phase 1: verify BLE + profile only (no stack windows)
    pwsh -NoProfile -File .\scripts\lab-cold-start-automation.ps1 -PreflightOnly -ResolveEsp

.EXAMPLE
    # Full fleet (all registered labels in adv) + custom partition for 7 headsets / 3 edges
    pwsh -NoProfile -File .\scripts\lab-cold-start-automation.ps1 -KillStale -NewCycle `
        -ExpectColors 1,2,3,4,5,6,7 `
        -PartitionPath .\docs\devices\esp32-lab-headset-partition.full-fleet.example.json
#>
param(
    [switch]$SkipBlePreflight,
    [string]$ExpectColors = '4,5,6,7',
    [double]$ScanTimeoutSec = 12,
    [switch]$SkipPartition,
    [string]$PartitionPath = '',
    [switch]$ResolveEsp,
    [switch]$KillStale,
    [switch]$NoCycle,
    [switch]$NewCycle,
    [string]$CycleTag = '',
    [switch]$WithDsp,
    [int]$DspDelaySec = 8,
    [switch]$WithCli,
    [switch]$NoEsp,
    [int]$MaxDevices = 12,
    [string[]]$ResolvePorts,
    [string[]]$ResolveLabels,
    [switch]$PreflightOnly
)

$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
Set-Location -LiteralPath $root

$py = Get-Command python -ErrorAction SilentlyContinue
if (-not $py) {
    throw 'python not on PATH (needed for BLE preflight).'
}

if (-not $SkipBlePreflight) {
    Write-Host "`n[lab-cold-start] BLE preflight (expect headset labels in advertising)..." -ForegroundColor Cyan
    $scanScript = Join-Path $root 'scripts\scan-and-register-devices.py'
    $args = @($scanScript, '--timeout', $ScanTimeoutSec, '--expect-colors', $ExpectColors)
    & python @args
    if ($LASTEXITCODE -ne 0) {
        throw "BLE preflight failed (exit $LASTEXITCODE). Power on headsets 4–7 (slow blink), retry."
    }
}

$profilePath = Join-Path $root 'var\temp\esp32-modules.json'
$resolveScript = Join-Path $root 'scripts\resolve-esp32-modules.ps1'
$mergeScript = Join-Path $root 'scripts\merge-esp32-target-partition.ps1'

if ($ResolveEsp -or -not (Test-Path -LiteralPath $profilePath)) {
    Write-Host "`n[lab-cold-start] Resolving COM → E* profile..." -ForegroundColor Cyan
    if ($ResolvePorts -and $ResolvePorts.Count -gt 0 -and $ResolveLabels -and $ResolveLabels.Count -gt 0) {
        & pwsh -NoProfile -File $resolveScript -Ports $ResolvePorts -Labels $ResolveLabels
    }
    elseif ($ResolvePorts -and $ResolvePorts.Count -gt 0) {
        & pwsh -NoProfile -File $resolveScript -Ports $ResolvePorts
    }
    elseif ($ResolveLabels -and $ResolveLabels.Count -gt 0) {
        & pwsh -NoProfile -File $resolveScript -Labels $ResolveLabels
    }
    else {
        & pwsh -NoProfile -File $resolveScript
    }
    if ($LASTEXITCODE -ne 0) {
        throw "resolve-esp32-modules.ps1 failed (exit $LASTEXITCODE)."
    }
}

if (-not $SkipPartition) {
    Write-Host "`n[lab-cold-start] Applying headset MAC partition (anti-storm)..." -ForegroundColor Cyan
    if ($PartitionPath) {
        & pwsh -NoProfile -File $mergeScript -ProfilePath $profilePath -PartitionPath $PartitionPath
    }
    else {
        & pwsh -NoProfile -File $mergeScript -ProfilePath $profilePath
    }
    if ($LASTEXITCODE -ne 0) {
        throw "merge-esp32-target-partition.ps1 failed (exit $LASTEXITCODE)."
    }
}

if ($PreflightOnly) {
    Write-Host "`n[lab-cold-start] -PreflightOnly: done (no stack started)." -ForegroundColor Green
    Write-Host "  Next — smoke stack without ESP: .\scripts\start-services.ps1 -KillStale -NewCycle -NoEsp" -ForegroundColor DarkGray
    Write-Host "  Next — full fleet: same script without -PreflightOnly (add -KillStale -NewCycle as needed)." -ForegroundColor DarkGray
    Write-Host "  Profile: $profilePath" -ForegroundColor DarkGray
    exit 0
}

$startScript = Join-Path $root 'scripts\start-services.ps1'
$startArgs = @('-NoProfile', '-File', $startScript)
if ($KillStale) { $startArgs += '-KillStale' }
if ($NoCycle) { $startArgs += '-NoCycle' }
if ($NewCycle) { $startArgs += '-NewCycle' }
if ($CycleTag) { $startArgs += '-CycleTag', $CycleTag }
if ($WithDsp) { $startArgs += '-WithDsp'; $startArgs += '-DspDelaySec', "$DspDelaySec" }
if ($WithCli) { $startArgs += '-WithCli' }
if ($NoEsp) { $startArgs += '-NoEsp' }
if ($MaxDevices -ne 12) { $startArgs += '-MaxDevices', "$MaxDevices" }
# Profile already exists and has partition; do not re-resolve unless user passed -ResolveEsp above
# start-services would skip resolve if file exists — we already wrote partitioned profile

Write-Host "`n[lab-cold-start] Launching stack (start-services)..." -ForegroundColor Cyan
& pwsh @startArgs
exit $LASTEXITCODE
