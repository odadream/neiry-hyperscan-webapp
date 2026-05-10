# Neiry System Orchestrator — concert track
# Unified start / stop / restart / status for the full stack.
# Analog to TheaterTracker's stack.ps1.

param(
    [Parameter(Mandatory = $false)]
    [ValidateSet('start', 'stop', 'restart', 'status', 'help')]
    [string]$Command = 'help',

    # start options
    [switch]$NoEsp,
    [switch]$WithDsp,
    [switch]$WithCli,
    [switch]$ResolveEsp,
    [int]$MaxDevices = 12,
    [switch]$KillStale,

    # status options
    [switch]$Watch
)

$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path

# ── Color helpers ───────────────────────────────────────────────────────────
function Write-Ok($msg)  { Write-Host $msg -ForegroundColor Green }
function Write-Warn($msg) { Write-Host $msg -ForegroundColor Yellow }
function Write-Err($msg)  { Write-Host $msg -ForegroundColor Red }
function Write-Info($msg) { Write-Host $msg -ForegroundColor Cyan }

# ── Service descriptors ─────────────────────────────────────────────────────
$services = @(
    @{ Name = 'Gateway';     TcpPort = 8081;  HealthUrl = 'http://127.0.0.1:8081';    Kind = 'ws' },
    @{ Name = 'Dashboard';   TcpPort = 5173;  HealthUrl = 'http://127.0.0.1:5173';    Kind = 'http' },
    @{ Name = 'DSP Engine';  TcpPort = 8082;  HealthUrl = 'http://127.0.0.1:8082/api/session/status'; Kind = 'http' },
    @{ Name = 'ESP Fleet';   TcpPort = 18888; HealthUrl = 'http://127.0.0.1:18888/health'; Kind = 'http' }
)

# ── Status probe ────────────────────────────────────────────────────────────
function Test-ServiceStatus($svc) {
    $tcp = Test-NetConnection -ComputerName 127.0.0.1 -Port $svc.TcpPort -WarningAction SilentlyContinue
    $tcpOk = $tcp.TcpTestSucceeded

    $httpOk = $false
    $detail = ''
    if ($tcpOk -and $svc.Kind -eq 'http' -and $svc.HealthUrl) {
        try {
            $resp = Invoke-WebRequest -Uri $svc.HealthUrl -TimeoutSec 3 -UseBasicParsing -ErrorAction Stop
            $httpOk = $resp.StatusCode -eq 200
            $detail = $resp.Content | ConvertFrom-Json -ErrorAction SilentlyContinue | Out-String -Width 80
        } catch {
            $httpOk = $false
        }
    }

    $overall = $tcpOk
    if ($svc.Kind -eq 'http') { $overall = $tcpOk -and $httpOk }

    return [PSCustomObject]@{
        Name     = $svc.Name
        Port     = $svc.TcpPort
        Tcp      = $tcpOk
        Http     = $httpOk
        Overall  = $overall
        Detail   = $detail.Trim()
    }
}

function Get-EspFleetDetail() {
    try {
        $r = Invoke-WebRequest 'http://127.0.0.1:18888/health' -TimeoutSec 3 -UseBasicParsing
        $j = $r.Content | ConvertFrom-Json
        $modules = $j.modules
        if ($modules) {
            $ok = ($modules | Where-Object { $_.ok -eq $true }).Count
            return "$ok/$($modules.Count) modules OK"
        }
    } catch { }
    return 'unknown'
}

function Get-DspDetail() {
    try {
        $r = Invoke-WebRequest 'http://127.0.0.1:8082/api/session/status' -TimeoutSec 3 -UseBasicParsing
        $j = $r.Content | ConvertFrom-Json
        return "recording=$($j.recording) devices=$($j.devices.Count)"
    } catch { }
    return 'unknown'
}

# ── STATUS ──────────────────────────────────────────────────────────────────
function Show-Status() {
    Write-Info "`nNeiry System Status"
    Write-Info ('=' * 50)

    $anyUp = $false
    foreach ($svc in $services) {
        $st = Test-ServiceStatus $svc
        $icon = if ($st.Overall) { '[OK]' } else { '[OFF]' }
        $color = if ($st.Overall) { 'Green' } else { 'DarkGray' }
        Write-Host "  $($st.Name.PadRight(14)) port $($st.Port.ToString().PadRight(5)) $icon" -ForegroundColor $color

        if ($st.Overall) {
            $anyUp = $true
            if ($svc.Name -eq 'ESP Fleet') {
                Write-Ok "    $(Get-EspFleetDetail)"
            }
            if ($svc.Name -eq 'DSP Engine') {
                Write-Ok "    $(Get-DspDetail)"
            }
        }
    }

    # Headset summary (from ESP fleet health if available)
    if ($anyUp) {
        try {
            $fh = Invoke-WebRequest 'http://127.0.0.1:18888/health' -TimeoutSec 3 -UseBasicParsing | ConvertFrom-Json
            $devices = @()
            foreach ($m in $fh.modules) {
                foreach ($d in $m.devices) {
                    $devices += [PSCustomObject]@{ Label = $d.label; State = $d.state; MAC = $d.mac }
                }
            }
            $streaming = ($devices | Where-Object { $_.State -eq 'streaming' }).Count
            $connected = ($devices | Where-Object { $_.State -eq 'connected' }).Count
            Write-Info "`n  Headsets $($devices.Count) registered"
            Write-Ok "    Streaming:  $streaming"
            if ($connected -gt 0) { Write-Warn "    Connected:  $connected (idle)" }
            if ($devices.Count -gt 0 -and ($streaming + $connected) -lt $devices.Count) {
                $disconnected = $devices.Count - $streaming - $connected
                Write-Err "    Disconnected: $disconnected"
            }
        } catch {
            Write-Warn "  Headset detail unavailable (fleet health failed)"
        }
    }

    # Cycle info
    $cycleFile = Join-Path $root 'var/logs/cycle/current.json'
    if (Test-Path $cycleFile) {
        $c = Get-Content $cycleFile -Raw | ConvertFrom-Json
        Write-Info "`n  Cycle: $($c.runId)"
    }

    Write-Host ''
}

# ── START ───────────────────────────────────────────────────────────────────
function Start-Stack() {
    if ($KillStale) {
        Write-Warn "Killing stale processes first..."
        pwsh -NoProfile -File (Join-Path $root 'scripts/stop-services.ps1') -Force
        Start-Sleep 2
    }

    $argsList = @()
    if ($NoEsp)   { $argsList += '-NoEsp' }
    if ($WithDsp) { $argsList += '-WithDsp' }
    if ($WithCli) { $argsList += '-WithCli' }
    if ($ResolveEsp) { $argsList += '-ResolveEsp' }
    if ($MaxDevices -ne 12) { $argsList += "-MaxDevices $MaxDevices" }

    Write-Info "Starting Neiry stack..."
    if ($argsList.Count -gt 0) {
        Write-Info "  Options: $($argsList -join ' ')"
    }

    & pwsh -NoProfile -File (Join-Path $root 'scripts/start-services.ps1') @argsList
}

# ── STOP ────────────────────────────────────────────────────────────────────
function Stop-Stack() {
    Write-Info "Stopping Neiry stack..."
    & pwsh -NoProfile -File (Join-Path $root 'scripts/stop-services.ps1')
}

# ── WATCH MODE ──────────────────────────────────────────────────────────────
function Watch-Status() {
    while ($true) {
        Clear-Host
        Show-Status
        Start-Sleep 2
    }
}

# ── HELP ────────────────────────────────────────────────────────────────────
function Show-Help() {
    Write-Info @"
Neiry System Orchestrator
=========================

Usage: .\scripts\neiry.ps1 <command> [options]

Commands:
  start    Launch the full stack (delegates to start-services.ps1)
  stop     Gracefully shutdown all services
  restart  stop + start
  status   Show health of Gateway, Dashboard, DSP, ESP Fleet, headsets
  help     Show this message

Start options:
  -NoEsp       Skip ESP fleet
  -WithDsp     Start DSP Engine
  -WithCli     Start Windows BLE CLI (debug only)
  -ResolveEsp  Re-resolve ESP modules
  -MaxDevices N Max devices for CLI (default 12)
  -KillStale   Kill prior processes before start

Status options:
  -Watch       Auto-refresh status every 2 seconds

Examples:
  .\scripts\neiry.ps1 status
  .\scripts\neiry.ps1 start -WithDsp -KillStale
  .\scripts\neiry.ps1 status -Watch
  .\scripts\neiry.ps1 restart -WithDsp
"@
}

# ── MAIN DISPATCH ───────────────────────────────────────────────────────────
switch ($Command) {
    'status'  { if ($Watch) { Watch-Status } else { Show-Status } }
    'start'   { Start-Stack }
    'stop'    { Stop-Stack }
    'restart' { Stop-Stack; Start-Sleep 3; Start-Stack }
    'help'    { Show-Help }
    default   { Show-Help }
}
