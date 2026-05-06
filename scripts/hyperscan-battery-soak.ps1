#Requires -Version 7.2
<#
.SYNOPSIS
    Launch overnight headset discharge / longevity logging (fleet health + Gateway WS).

.DESCRIPTION
    Prerequisites (unless -StartServices):
      - Gateway on ws://127.0.0.1:8081
      - ESP fleet orchestrator (http://127.0.0.1:18888/health — same as start-services default)

    Creates var/logs/battery-soak/soak_<timestamp>/ with:
      - run-manifest.json
      - gateway.ndjson           (gateway-soak-logger.cjs via node from apps/gateway)
      - fleet-health.jsonl      (polling fleet /health every -PollSec)

    After the run:
      python scripts/battery-soak/plot-soak.py --gateway ... --fleet ... --out-dir ...

    Note: EEG path over ESP32 does not expose per-packet SOC. Use device.stats deltas and
    connection drops as proxies; device.battery is logged only if something feeds Gateway
    (e.g. OSC /neiry/status/…/battery or compact DSP payloads with bat).

.PARAMETER Hours
    Wall-clock duration before stopping soak loggers (~ceil to fleet poll iterations).

.PARAMETER GatewayWs
    WebSocket URL for Gateway.

.PARAMETER FleetUrl
    Fleet aggregated health endpoint.

.PARAMETER PollSec
    Interval for fleet-health-poll.ps1.

.PARAMETER StartServices
    If set, launches scripts/start-services.ps1 -KillStale first (allows extra args via $env:NEIRY_SOAK_SERVICE_ARGS).

.EXAMPLE
    pwsh -NoProfile -File .\scripts\hyperscan-battery-soak.ps1 -Hours 8

.EXAMPLE
    $env:NEIRY_SOAK_SERVICE_ARGS = '-ApplyHeadsetPartition'
    pwsh -NoProfile -File .\scripts\hyperscan-battery-soak.ps1 -Hours 12 -StartServices
#>
param(
    [Parameter(Mandatory)]
    [ValidateRange(1.0 / 60.0, 720)] # 1 .. 43200 мин (30 дней)
    [double]$Hours,
    [string]$GatewayWs = 'ws://127.0.0.1:8081',
    [string]$FleetUrl = 'http://127.0.0.1:18888/health',
    [int]$PollSec = 60,
    [int]$StatsIntervalMs = 60000,
    [switch]$StartServices
)

$ErrorActionPreference = 'Stop'
$RepoRoot = Split-Path -Parent $PSScriptRoot
$Tag = Get-Date -Format 'yyyyMMdd-HHmmss'
$RunDir = Join-Path (Join-Path $RepoRoot 'var\logs\battery-soak') "soak_$Tag"

New-Item -ItemType Directory -Path $RunDir -Force | Out-Null

$gwLog = Join-Path $RunDir 'gateway.ndjson'
$fleetLog = Join-Path $RunDir 'fleet-health.jsonl'
$manifest = @{
    schema    = 'neiry.battery-soak.v1'
    startedAt = (Get-Date).ToUniversalTime().ToString('o')
    hours     = $Hours
    gatewayWs = $GatewayWs
    fleetUrl  = $FleetUrl
    pollSec   = $PollSec
    artifacts = @{ gatewayNdjson = $gwLog; fleetHealthJsonl = $fleetLog }
    bridgeLogsHint   = 'var/logs/esp32-bridge/<E*>/run_*/*.jsonl (per-edge bridge diagnostics)'
    statsIntervalMs  = $StatsIntervalMs
} | ConvertTo-Json -Depth 6

Set-Content -LiteralPath (Join-Path $RunDir 'run-manifest.json') -Value $manifest -Encoding utf8

if ($StartServices) {
    $extra = $env:NEIRY_SOAK_SERVICE_ARGS
    if ([string]::IsNullOrWhiteSpace($extra)) { $extra = '' }
    Write-Host "[soak] Starting Neiry stack (start-services -KillStale) $extra" -ForegroundColor Cyan
    $ss = Join-Path $RepoRoot 'scripts\start-services.ps1'
    $extraToks = @($extra.Trim() -split '\s+' | Where-Object { $_ })
    # Single -ArgumentList string so -File path with spaces (e.g. "LAB Neiry") is not split.
    $svcLine = "-NoProfile -ExecutionPolicy Bypass -File `"$ss`" -KillStale"
    if ($extraToks.Count -gt 0) {
        $svcLine += ' ' + ($extraToks -join ' ')
    }
    Start-Process pwsh.exe -WorkingDirectory $RepoRoot -ArgumentList $svcLine -WindowStyle Minimized `
        | Out-Null
    Write-Host '[soak] Waiting 55s for Gateway + Fleet to settle…' -ForegroundColor DarkGray
    Start-Sleep -Seconds 55
}

$fleetPoll = Join-Path $PSScriptRoot 'battery-soak\fleet-health-poll.ps1'
if (-not (Test-Path -LiteralPath $fleetPoll)) {
    throw "Missing fleet poller script: $fleetPoll"
}

$gwDir = Join-Path $RepoRoot 'apps\gateway'
$gwLogger = Join-Path $PSScriptRoot 'battery-soak\gateway-soak-logger.cjs'
$gwWsPkg = Join-Path $gwDir 'node_modules\ws\package.json'
$rootWsPkg = Join-Path $RepoRoot 'node_modules\ws\package.json'
if (-not ((Test-Path -LiteralPath $gwWsPkg) -or (Test-Path -LiteralPath $rootWsPkg))) {
    throw "Gateway deps missing — run npm install at repo root and/or npm install in apps/gateway"
}

Write-Host "[soak] Run directory: $RunDir" -ForegroundColor Green

$nodeExe = Get-Command node.exe -ErrorAction Stop | Select-Object -ExpandProperty Source
# Single -ArgumentList string: paths (--out etc.) must stay quoted through CreateProcess when repo path has spaces.
$nodeArgs = "`"$gwLogger`" --out `"$gwLog`" --url `"$GatewayWs`""
$gwProc = Start-Process -FilePath $nodeExe `
    -WorkingDirectory $gwDir `
    -ArgumentList $nodeArgs `
    -Environment @{ STATS_INTERVAL_MS = "$StatsIntervalMs" } `
    -WindowStyle Hidden `
    -PassThru

$totalSec = [int][math]::Max(3600 * $Hours, $PollSec * 2)
$maxIter = [int][math]::Ceiling($totalSec / [double]$PollSec)

$pwExe = Get-Command pwsh.exe -ErrorAction Stop | Select-Object -ExpandProperty Source
$fleetArgs =
    "-NoProfile -ExecutionPolicy Bypass -File `"$fleetPoll`" -OutFile `"$fleetLog`" -FleetUrl `"$FleetUrl`" -IntervalSec $PollSec -MaxIterations $maxIter"
$fleetProc = Start-Process -FilePath $pwExe `
    -WorkingDirectory $RepoRoot `
    -ArgumentList $fleetArgs `
    -WindowStyle Hidden `
    -PassThru

Write-Host "[soak] Gateway logger PID $($gwProc.Id); fleet poll PID $($fleetProc.Id)" -ForegroundColor DarkGray
Write-Host "[soak] Fleet poll iterations≈ $maxIter (≈ $($maxIter * $PollSec / 3600.0) h at $PollSec s)" -ForegroundColor DarkGray
Write-Host "[soak] Waiting for fleet poller to finish…"

Wait-Process -InputObject $fleetProc -Timeout ($totalSec + 600) -ErrorAction Stop

try {
    Stop-Process -Id $gwProc.Id -Force -ErrorAction Stop
}
catch {
}
Start-Sleep -Milliseconds 1200

Write-Host "`n[soak] Done. Plot:" -ForegroundColor Green
Write-Host "  python scripts/battery-soak/plot-soak.py --gateway `"$gwLog`" --fleet `"$fleetLog`" --out-dir `"$RunDir`"" -ForegroundColor Cyan
