# Neiry Service Launcher — starts Gateway, Dashboard, CLI in separate windows
# Optional: OSC splitter for TouchDesigner

param(
    [switch]$KillStale,
    [switch]$TouchDesigner,
    [switch]$LegacyFrameMode,
    [int]$FrameRateHz = 30,
    [switch]$Help
)

$root = "D:\YandexDisk\_ODA2\Software\LAB Neiry\neiry-hyperscan-webapp"

# ── Help ───────────────────────────────────────────────────────────
if ($Help) {
    Write-Host @"

Neiry Service Launcher
======================

Usage:
    .\start-services.ps1 [options]

Options:
    -KillStale        Kill stale node processes and free ports before starting
    -TouchDesigner    Enable OSC splitter for TouchDesigner (port 7003)
                      Gateway listens on 7000, splitter fans out 7002 -> 7000 + 7003
    -LegacyFrameMode  Disable G-A frame pipeline (GATEWAY_V2_FRAME_MODE=false).
                      Use only when running pre-G-A WS clients. Dashboard
                      requires the default (frame mode ON).
    -FrameRateHz N    Override GATEWAY_FRAME_RATE_HZ (default 30).
    -Help             Show this help message

Examples:
    .\start-services.ps1                          # default
    .\start-services.ps1 -KillStale               # with cleanup
    .\start-services.ps1 -TouchDesigner           # + TouchDesigner feed
    .\start-services.ps1 -KillStale -TouchDesigner # cleanup + TD

Per-service restart (if one crashes):
    Gateway:   cd apps\gateway  ; `$env:NODE_OPTIONS='--max-old-space-size=4096'; npx tsx src/index.ts
    Dashboard: cd apps\dashboard; npx vite
    CLI:       cd apps\cli      ; npx tsx src/core/index.ts --auto --max-devices 3 --duration 999999

With TouchDesigner mode, Gateway needs a different OSC port:
    Gateway:   cd apps\gateway  ; `$env:NODE_OPTIONS='--max-old-space-size=4096'; `$env:GATEWAY_OSC_PORT='7000'; npx tsx src/index.ts

"@ -ForegroundColor Cyan
    exit 0
}

# ── Kill stale processes ───────────────────────────────────────────
if ($KillStale) {
    Write-Host "`nKilling stale node processes..." -ForegroundColor Yellow
    Get-Process node -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
    Start-Sleep 1
}

# Clean CLI lock file
$cliLock = "$env:TEMP\neiry-cli.pid"
if (Test-Path $cliLock) {
    Remove-Item $cliLock -Force -ErrorAction SilentlyContinue
    Write-Host "Removed stale CLI lock: $cliLock" -ForegroundColor Yellow
}

# Clean port 8081
$portConn = Get-NetTCPConnection -LocalPort 8081 -ErrorAction SilentlyContinue
if ($portConn) {
    $portConn | ForEach-Object {
        Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue
    }
    Write-Host "Freed port 8081" -ForegroundColor Yellow
    Start-Sleep 1
}

# ── TouchDesigner: start OSC splitter ──────────────────────────────
if ($TouchDesigner) {
    Write-Host "`n[TD] Enabling TouchDesigner OSC feed..." -ForegroundColor Cyan
    $splitterCmd = "title Neiry OSC Splitter && cd /d `"$root`" && python apps/cli/src/tools/development/osc-splitter.py --listen-port 7002 --forward 127.0.0.1:7000 127.0.0.1:7003"
    Start-Process cmd.exe -ArgumentList "/k", $splitterCmd
    Write-Host "[TD] OSC Splitter listening on 7002 -> 7000 (Gateway) + 7003 (TouchDesigner)" -ForegroundColor Green
    Start-Sleep 2
}

# ── Gateway env (G-A: frame mode ON by default) ────────────────────
# Compose env-injection prefix that runs inside the cmd.exe shell of the
# Gateway window (`set` is per-process, no leakage to other windows).
$frameMode = if ($LegacyFrameMode) { "false" } else { "true" }
$gatewayEnv = "set GATEWAY_V2_FRAME_MODE=$frameMode && set GATEWAY_FRAME_RATE_HZ=$FrameRateHz"
if ($TouchDesigner) {
    $gatewayEnv += " && set GATEWAY_OSC_PORT=7000"
}

# ── Service definitions ────────────────────────────────────────────
$services = @(
    @{ Name = "Gateway";  Dir = "$root\apps\gateway";  Cmd = "$gatewayEnv && set NODE_OPTIONS=--max-old-space-size=4096 && npx tsx src/index.ts" },
    @{ Name = "Dashboard"; Dir = "$root\apps\dashboard"; Cmd = "npx vite" },
    @{ Name = "CLI";      Dir = "$root\apps\cli";      Cmd = "npx tsx src/core/index.ts --auto --max-devices 3 --duration 999999" }
)

# ── Launch services in separate windows ────────────────────────────
Write-Host "=== Neiry Service Launcher ===" -ForegroundColor Cyan
Write-Host "Root: $root" -ForegroundColor DarkGray
Write-Host "Frame mode: GATEWAY_V2_FRAME_MODE=$frameMode (rate=${FrameRateHz}Hz)" -ForegroundColor DarkGray
if ($TouchDesigner) {
    Write-Host "TouchDesigner: OSC on port 7003 (via splitter on 7002)" -ForegroundColor Magenta
}

# Helper to start a service in its own cmd window
function Start-NeiryService {
    param(
        [string]$Name,
        [string]$WorkingDir,
        [string]$Command
    )
    Write-Host "Starting $Name..." -ForegroundColor Green
    $title = "Neiry $Name"
    $fullCmd = "title $title && cd /d `"$WorkingDir`" && $Command"
    Start-Process cmd.exe -ArgumentList "/k", $fullCmd
}

Start-Sleep -Milliseconds 500
Start-NeiryService -Name $services[0].Name -WorkingDir $services[0].Dir -Command $services[0].Cmd

Start-Sleep 3
Start-NeiryService -Name $services[1].Name -WorkingDir $services[1].Dir -Command $services[1].Cmd

Start-Sleep 2
Start-NeiryService -Name $services[2].Name -WorkingDir $services[2].Dir -Command $services[2].Cmd

Write-Host "`nAll services launched in separate windows." -ForegroundColor Green

# ── Post-launch info ───────────────────────────────────────────────
Write-Host "`n──────────────────────────────────────────────" -ForegroundColor DarkGray
Write-Host "Per-service restart commands (if one crashes):" -ForegroundColor Yellow
if ($TouchDesigner) {
    Write-Host "  Gateway:   cd apps\gateway  ; `$env:NODE_OPTIONS='--max-old-space-size=4096'; `$env:GATEWAY_OSC_PORT='7000'; `$env:GATEWAY_V2_FRAME_MODE='$frameMode'; `$env:GATEWAY_FRAME_RATE_HZ='$FrameRateHz'; npx tsx src/index.ts" -ForegroundColor Gray
} else {
    Write-Host "  Gateway:   cd apps\gateway  ; `$env:NODE_OPTIONS='--max-old-space-size=4096'; `$env:GATEWAY_V2_FRAME_MODE='$frameMode'; `$env:GATEWAY_FRAME_RATE_HZ='$FrameRateHz'; npx tsx src/index.ts" -ForegroundColor Gray
}
Write-Host "  Dashboard: cd apps\dashboard; npx vite" -ForegroundColor Gray
Write-Host "  CLI:       cd apps\cli      ; npx tsx src/core/index.ts --auto --max-devices 3 --duration 999999" -ForegroundColor Gray
if ($TouchDesigner) {
    Write-Host "  Splitter:  python apps\cli\src\tools\development\osc-splitter.py --listen-port 7002 --forward 127.0.0.1:7000 127.0.0.1:7003" -ForegroundColor Gray
    Write-Host "`nTouchDesigner: OSC In CHOP -> Network Port = 7003" -ForegroundColor Magenta
}
Write-Host "──────────────────────────────────────────────" -ForegroundColor DarkGray
Write-Host "Stop all: .\scripts\stop-services.ps1" -ForegroundColor Cyan
Write-Host "Help:     .\scripts\start-services.ps1 -Help" -ForegroundColor Cyan
