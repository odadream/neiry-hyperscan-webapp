# Neiry Service Launcher - starts Gateway, Dashboard, CLI in separate windows
# Optional: TouchDesigner OSC splitter; optional DSP Engine (LSL -> OSC) for v3 stack

param(
    [switch]$KillStale,
    [switch]$TouchDesigner,
    [switch]$LegacyFrameMode,
    [int]$FrameRateHz = 30,
    [int]$MaxDevices = 12,
    [switch]$WithDsp,
    [int]$DspDelaySec = 8,
    [switch]$Help
)

$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path

if ($Help) {
    Write-Host @'

Neiry Service Launcher
======================
  -KillStale        Free port 8081 + CLI lock; kills ALL node.exe (aggressive)
  -TouchDesigner    OSC splitter 7002 -> Gateway 7000 + TD 7003
  -LegacyFrameMode  GATEWAY_V2_FRAME_MODE=false
  -FrameRateHz N    Gateway frame rate (default 30)
  -MaxDevices N     CLI --max-devices (default 12; legacy script used 3)
  -WithDsp          Start apps/dsp-engine after CLI (waits DspDelaySec for LSL)
  -DspDelaySec N    Seconds before DSP start (default 8)
                    DSP polls for LSL until streams appear (set DSP_EXIT_IF_NO_LSL=1 to exit if none)

BLE path (default): CLI uses the Windows Bluetooth stack (Web Bluetooth / Noble) — no ESP32.
ESP32 path (optional): USB bridge firmware + scripts/esp32-bridge-start.ps1 (COM) is a separate
  pipeline; this launcher does not start it so COM ports and bridge layout stay explicit.

'@ -ForegroundColor Cyan
    exit 0
}

if ($KillStale) {
    Write-Host "`nKilling stale node processes..." -ForegroundColor Yellow
    Get-Process node -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
    Start-Sleep 1
}

$cliLock = "$env:TEMP\neiry-cli.pid"
if (Test-Path $cliLock) {
    Remove-Item $cliLock -Force -ErrorAction SilentlyContinue
    Write-Host "Removed stale CLI lock: $cliLock" -ForegroundColor Yellow
}

$portConn = Get-NetTCPConnection -LocalPort 8081 -ErrorAction SilentlyContinue
if ($portConn) {
    $portConn | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }
    Write-Host "Freed port 8081" -ForegroundColor Yellow
    Start-Sleep 1
}

if ($TouchDesigner) {
    Write-Host "`n[TD] OSC splitter..." -ForegroundColor Cyan
    $splitterCmd = "title Neiry OSC Splitter && cd /d `"$root`" && python apps/cli/src/tools/development/osc-splitter.py --listen-port 7002 --forward 127.0.0.1:7000 127.0.0.1:7003"
    Start-Process cmd.exe -ArgumentList "/k", $splitterCmd
    Start-Sleep 2
}

$frameMode = if ($LegacyFrameMode) { "false" } else { "true" }
$gatewayEnv = "set GATEWAY_V2_FRAME_MODE=$frameMode && set GATEWAY_FRAME_RATE_HZ=$FrameRateHz"
if ($TouchDesigner) { $gatewayEnv += " && set GATEWAY_OSC_PORT=7000" }

$cliCmd = "npx tsx src/core/index.ts --auto --max-devices $MaxDevices --duration 999999"
$services = @(
    @{ Name = "Gateway"; Dir = "$root\apps\gateway"; Cmd = "$gatewayEnv && set NODE_OPTIONS=--max-old-space-size=4096 && npx tsx src/index.ts" },
    @{ Name = "Dashboard"; Dir = "$root\apps\dashboard"; Cmd = "npm run dev" },
    @{ Name = "CLI"; Dir = "$root\apps\cli"; Cmd = $cliCmd }
)

Write-Host "=== Neiry Service Launcher ===" -ForegroundColor Cyan
Write-Host "Root: $root" -ForegroundColor DarkGray
Write-Host "CLI max devices: $MaxDevices | WithDsp: $WithDsp" -ForegroundColor DarkGray

function Start-NeiryService {
    param([string]$Name, [string]$WorkingDir, [string]$Command)
    Write-Host "Starting $Name..." -ForegroundColor Green
    $fullCmd = "title Neiry $Name && cd /d `"$WorkingDir`" && $Command"
    Start-Process cmd.exe -ArgumentList "/k", $fullCmd
}

Start-Sleep -Milliseconds 500
Start-NeiryService -Name $services[0].Name -WorkingDir $services[0].Dir -Command $services[0].Cmd
Start-Sleep 3
Start-NeiryService -Name $services[1].Name -WorkingDir $services[1].Dir -Command $services[1].Cmd
Start-Sleep 2
Start-NeiryService -Name $services[2].Name -WorkingDir $services[2].Dir -Command $services[2].Cmd

if ($WithDsp) {
    Write-Host "Waiting ${DspDelaySec}s before DSP (LSL from CLI)..." -ForegroundColor DarkGray
    Start-Sleep -Seconds $DspDelaySec
    Start-NeiryService -Name "DSP" -WorkingDir "$root\apps\dsp-engine" -Command "set DSP_CONFIG=config.json && python src/main.py"
}

Write-Host "`nLaunched. Stop: .\scripts\stop-services.ps1 | ESP32: .\scripts\esp32-bridge-start.ps1" -ForegroundColor Green
Write-Host "  Dashboard: http://127.0.0.1:5173/  (if busy, Vite picks next port — see Neiry Dashboard window)" -ForegroundColor DarkGray
Write-Host "  Gateway:   ws://127.0.0.1:8081" -ForegroundColor DarkGray
