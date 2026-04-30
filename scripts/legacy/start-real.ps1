#!/usr/bin/env pwsh
#Requires -Version 7.0
<#
.DEPRECATED (2026-04-26)
    This script has been moved to scripts/legacy/.
    Reason: Depends on pipeline-launcher.py (also deprecated) and uses incorrect CLI path.
    Use instead: .\scripts\start-services.ps1
#>
<#
.SYNOPSIS
    Start full Neiry EEG pipeline in real mode with a single command.
.DESCRIPTION
    1. Kills any existing pipeline processes
    2. Starts pipeline-launcher.py (HTTP API, OSC bridge, visualizer)
    3. Starts CLI with lsl-bridge-with-dsp.py (BLE + LSL + bandpower DSP)
    4. Waits for devices to connect (~35s)
    5. Auto-starts remaining modules via HTTP API
    6. All output in a single terminal window
.EXAMPLE
    .\start-real.ps1
    .\start-real.ps1 -Devices 2
    .\start-real.ps1 -NoAutoStart
#>
param(
    [int]$Devices = 3,
    [switch]$NoAutoStart,
    [int]$ControlPort = 9000,
    [int]$OscPort = 7002
)

$ErrorActionPreference = "Stop"
$root = $PSScriptRoot
if (-not $root) { $root = Get-Location }

# ── Kill any existing processes ──────────────────────────────────────────
Write-Host "`n[INIT] Stopping any existing pipeline processes..." -ForegroundColor Cyan
$targets = Get-Process -Name python, node -ErrorAction SilentlyContinue | Where-Object {
    $cmd = (Get-CimInstance Win32_Process -Filter "ProcessId=$($_.Id)" -ErrorAction SilentlyContinue).CommandLine
    $cmd -and ($cmd -like "*pipeline-launcher*" -or $cmd -like "*index.ts*" -or $cmd -like "*lsl-bridge*" -or $cmd -like "*osc-bridge*")
}
foreach ($p in $targets) {
    Write-Host "  Killing PID $($p.Id)"
    Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue
}
Start-Sleep -Seconds 1

# ── Start Launcher (HTTP API + OSC Bridge + HTTP Server) ─────────────────
Write-Host "`n[1/4] Starting Pipeline Launcher (HTTP API port $ControlPort)..." -ForegroundColor Green
$launcherArgs = @(
    "pipeline-launcher.py",
    "--mode", "real",
    "--devices", "$Devices",
    "--no-auto-start"
)
$launcher = Start-Process -FilePath "python" -ArgumentList $launcherArgs `
    -WorkingDirectory $root -NoNewWindow -PassThru
Write-Host "  Launcher PID: $($launcher.Id)"

# Wait for HTTP API
$apiReady = $false
for ($i = 0; $i -lt 20; $i++) {
    try {
        $resp = curl -s -o nul -w "%{http_code}" "http://localhost:$ControlPort/api/status" 2>$null
        if ($resp -eq "200") {
            $apiReady = $true
            Write-Host "  HTTP API ready!"
            break
        }
    } catch { }
    Start-Sleep -Milliseconds 500
}
if (-not $apiReady) {
    Write-Error "Launcher HTTP API did not start"
    exit 1
}

# ── Start CLI (BLE + LSL Bridge with DSP) ────────────────────────────────
Write-Host "`n[2/4] Starting Neiry CLI (BLE + LSL Bridge + DSP)..." -ForegroundColor Green
$cliWorkingDir = Join-Path $root "apps\cli"
$cliArgs = "/c npx tsx src\index.ts --auto --max-devices $Devices --duration 0"
$cli = Start-Process -FilePath "cmd" -ArgumentList $cliArgs `
    -WorkingDirectory $cliWorkingDir -NoNewWindow -PassThru
Write-Host "  CLI PID: $($cli.Id)"

# ── Wait for CLI to connect all devices ──────────────────────────────────
Write-Host "`n[3/4] Waiting for CLI to connect $Devices device(s)..." -ForegroundColor Yellow
$sw = [System.Diagnostics.Stopwatch]::StartNew()
$connectTimeout = 90

while ($sw.Elapsed.TotalSeconds -lt $connectTimeout) {
    if ($cli.HasExited) {
        Write-Error "CLI process exited unexpectedly"
        exit 1
    }

    $elapsed = [math]::Floor($sw.Elapsed.TotalSeconds)
    if ($elapsed % 5 -eq 0 -and $elapsed -gt 0) {
        Write-Host "  ... ${elapsed}s elapsed" -ForegroundColor DarkGray
    }

    # Typical connect time for 3 devices is ~35s
    if ($elapsed -ge 35) {
        break
    }
    Start-Sleep -Seconds 1
}

Write-Host "  Devices should be connected ($([math]::Floor($sw.Elapsed.TotalSeconds))s)" -ForegroundColor Green

# ── Auto-start pipeline via HTTP API ─────────────────────────────────────
if (-not $NoAutoStart) {
    Write-Host "`n[4/4] Starting OSC bridge and HTTP server via API..." -ForegroundColor Green
    $body = '{"action":"start_real"}'
    try {
        $resp = curl -s -X POST "http://localhost:$ControlPort/api/cmd" `
            -H "Content-Type: application/json" -d $body --max-time 10 2>$null
        if ($resp -like "*success*true*") {
            Write-Host "  Pipeline started successfully" -ForegroundColor Green
        } else {
            Write-Warning "API returned: $resp"
        }
    } catch {
        Write-Warning "Failed to auto-start pipeline: $_"
    }
} else {
    Write-Host "`n[4/4] Skipping auto-start (--no-auto-start)" -ForegroundColor Yellow
}

# ── Final status ─────────────────────────────────────────────────────────
Write-Host "`n============================================================" -ForegroundColor Cyan
Write-Host "  PIPELINE RUNNING" -ForegroundColor Green
Write-Host "============================================================" -ForegroundColor Cyan
Write-Host "  Control API:  http://localhost:$ControlPort"
Write-Host "  Visualizer:   http://localhost:3000"
Write-Host "  OSC port:     $OscPort"
Write-Host "  WebSocket:    ws://localhost:8080"
Write-Host ""
Write-Host "  Commands:"
Write-Host "    Get status:  Invoke-WebRequest http://localhost:$ControlPort/api/status"
Write-Host "    Stop all:    curl -X POST http://localhost:$ControlPort/api/cmd -d '{\"action\":\"stop_all\"}'"
Write-Host ""
Write-Host "  Press Ctrl+C to stop everything"
Write-Host "============================================================" -ForegroundColor Cyan

# ── Keep alive, monitor processes ────────────────────────────────────────
try {
    while ($true) {
        if ($launcher.HasExited) {
            Write-Warning "`n[ALERT] Launcher exited with code $($launcher.ExitCode)"
            break
        }
        if ($cli.HasExited) {
            Write-Warning "`n[ALERT] CLI exited with code $($cli.ExitCode)"
            break
        }
        Start-Sleep -Seconds 2
    }
} finally {
    Write-Host "`n[STOP] Cleaning up..." -ForegroundColor Red
    if (-not $cli.HasExited) { Stop-Process -Id $cli.Id -Force -ErrorAction SilentlyContinue }
    if (-not $launcher.HasExited) { Stop-Process -Id $launcher.Id -Force -ErrorAction SilentlyContinue }
    Write-Host "Done."
}
