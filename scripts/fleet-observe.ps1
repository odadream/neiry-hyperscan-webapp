#Requires -Version 7.2
<#
.SYNOPSIS
    Continuous fleet health observer with JSONL output and end-of-run summary.

.DESCRIPTION
    Polls the multi-bridge orchestrator's fleet HTTP /health every -IntervalSec
    seconds, computes per-module deltas (packets per second, silenceMs trend)
    and writes one JSON object per sample to var/logs/fleet/<ts>.jsonl.

    On Ctrl+C (or after -DurationSec) prints a summary:
        - per module: average pps, max silenceMs, % uptime (healthy samples)
        - overall: total samples, fleet ok ratio.

    See docs/ops/e2-edge-observability.md for E2 gate criteria.

.PARAMETER FleetUrl
    Override fleet HTTP base URL (default http://127.0.0.1:18888;
    falls back to GATEWAY_FLEET_CONTROL_URL env var if set).

.PARAMETER IntervalSec
    Polling interval (default 2).

.PARAMETER DurationSec
    Stop after this many seconds (0 = run until Ctrl+C).

.PARAMETER OutDir
    Override JSONL output directory (default var/logs/fleet).

.EXAMPLE
    pwsh -NoProfile -File .\scripts\fleet-observe.ps1 -DurationSec 120
#>
param(
    [string]$FleetUrl = 'http://127.0.0.1:18888',
    [int]$IntervalSec = 2,
    [int]$DurationSec = 0,
    [string]$OutDir = $null
)

$ErrorActionPreference = 'Continue'
if ($env:GATEWAY_FLEET_CONTROL_URL) {
    $FleetUrl = $env:GATEWAY_FLEET_CONTROL_URL.TrimEnd('/')
}

$root = Resolve-Path (Join-Path $PSScriptRoot '..')
if (-not $OutDir) {
    $OutDir = Join-Path (Join-Path (Join-Path $root 'var') 'logs') 'fleet'
}
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
$ts = (Get-Date).ToString('yyyyMMdd-HHmmss')
$logPath = Join-Path $OutDir "fleet-$ts.jsonl"
Write-Host "[fleet-observe] $FleetUrl every ${IntervalSec}s -> $logPath"

# Per-module accumulators
$prev = @{}
$accum = @{}
$startedAt = Get-Date
$totalSamples = 0
$okSamples = 0

function Update-Accum([string]$id, [int]$port, [bool]$healthy, [object]$status, [int]$pps, [long]$silenceMs) {
    if (-not $accum.ContainsKey($id)) {
        $accum[$id] = @{
            samples = 0
            healthy = 0
            ppsSum = 0.0
            ppsMax = 0
            silenceMax = 0L
            port = $port
        }
    }
    $a = $accum[$id]
    $a.samples += 1
    if ($healthy) { $a.healthy += 1 }
    if ($pps -ge 0) { $a.ppsSum += $pps; if ($pps -gt $a.ppsMax) { $a.ppsMax = $pps } }
    if ($silenceMs -gt $a.silenceMax) { $a.silenceMax = $silenceMs }
}

function Print-Summary {
    param([string]$why)
    $elapsed = ((Get-Date) - $startedAt).TotalSeconds
    Write-Host ""
    Write-Host "=== fleet-observe summary ($why; elapsed=$([math]::Round($elapsed,1))s, samples=$totalSamples) ===" -ForegroundColor Cyan
    if ($totalSamples -gt 0) {
        $okPct = [math]::Round(100.0 * $okSamples / $totalSamples, 1)
        Write-Host "fleet ok ratio: $okSamples/$totalSamples ($okPct%)"
    }
    $rows = @()
    foreach ($id in ($accum.Keys | Sort-Object)) {
        $a = $accum[$id]
        $avgPps = if ($a.samples -gt 0) { [math]::Round($a.ppsSum / $a.samples, 1) } else { 0 }
        $upPct = if ($a.samples -gt 0) { [math]::Round(100.0 * $a.healthy / $a.samples, 1) } else { 0 }
        $rows += [PSCustomObject]@{
            Module = $id
            Port = $a.port
            Samples = $a.samples
            UptimePct = $upPct
            AvgPps = $avgPps
            MaxPps = $a.ppsMax
            MaxSilenceMs = $a.silenceMax
        }
    }
    $rows | Format-Table -AutoSize | Out-String | Write-Host
    Write-Host "JSONL: $logPath"
}

# Non-interactive hosts (Cursor agent, CI) cannot set this; ignore.
try { [Console]::TreatControlCAsInput = $false } catch { }
$cancel = $false
try {
    while (-not $cancel) {
        if ($DurationSec -gt 0) {
            $elapsed = ((Get-Date) - $startedAt).TotalSeconds
            if ($elapsed -ge $DurationSec) { break }
        }
        $now = Get-Date
        $sample = [ordered]@{
            ts = $now.ToString('o')
            url = $FleetUrl
            ok = $false
            modules = @()
        }
        try {
            # Fleet may return HTTP 503 with a JSON body while sub-bridges are unhealthy;
            # Invoke-RestMethod throws — use curl (no --fail) so status does not discard the body.
            $raw = & curl.exe -sS --connect-timeout 2 -m 6 "$FleetUrl/health" 2>$null
            if ([string]::IsNullOrWhiteSpace($raw)) {
                throw [System.Exception]::new('empty /health response')
            }
            $h = $raw | ConvertFrom-Json
            $sample.ok = [bool]$h.ok
            $totalSamples += 1
            if ($h.ok) { $okSamples += 1 }
            foreach ($m in $h.modules) {
                $id = $m.id
                $port = [int]$m.port
                $packets = if ($m.status -and $m.status.packets -ne $null) { [long]$m.status.packets } else { 0L }
                $silenceMs = if ($m.status -and $m.status.silenceMs -ne $null) { [long]$m.status.silenceMs } else { -1L }
                $connected = if ($m.status -and $m.status.connected -ne $null) { [int]$m.status.connected } else { 0 }
                $discovered = if ($m.status -and $m.status.discovered -ne $null) { [int]$m.status.discovered } else { 0 }
                $pps = -1
                if ($prev.ContainsKey($id)) {
                    $dt = ($now - $prev[$id].at).TotalSeconds
                    if ($dt -gt 0) {
                        $delta = $packets - $prev[$id].packets
                        if ($delta -lt 0) { $delta = 0 }
                        $pps = [int]([math]::Round($delta / $dt))
                    }
                }
                $prev[$id] = @{ packets = $packets; at = $now }
                Update-Accum -id $id -port $port -healthy ([bool]$m.healthy) -status $m.status -pps $pps -silenceMs $silenceMs
                $sample.modules += [ordered]@{
                    id = $id
                    port = $port
                    healthy = [bool]$m.healthy
                    discovered = $discovered
                    connected = $connected
                    packets = $packets
                    pps = $pps
                    silenceMs = $silenceMs
                }
            }
        } catch {
            $sample.error = $_.Exception.Message
            Write-Host "[fleet-observe] $($now.ToString('HH:mm:ss')) UNREACHABLE: $($_.Exception.Message)" -ForegroundColor Yellow
        }
        ($sample | ConvertTo-Json -Compress -Depth 5) | Add-Content -LiteralPath $logPath -Encoding utf8

        $line = "$($now.ToString('HH:mm:ss')) ok=$($sample.ok) "
        foreach ($m in $sample.modules) {
            $line += "[$($m.id) c=$($m.connected) pps=$($m.pps) sil=$($m.silenceMs)] "
        }
        Write-Host $line
        Start-Sleep -Seconds $IntervalSec
    }
} finally {
    Print-Summary -why ($(if ($DurationSec -gt 0) { "duration=$DurationSec" } else { 'stopped' }))
}
