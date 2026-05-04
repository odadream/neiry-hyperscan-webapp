# Neiry Service Launcher — production path: Gateway + Dashboard + ESP32 fleet (orchestrator).
# Optional: Windows BLE CLI (debug parity), TouchDesigner OSC splitter, DSP Engine.

param(
    [switch]$KillStale,
    [switch]$TouchDesigner,
    [switch]$LegacyFrameMode,
    [int]$FrameRateHz = 30,
    [int]$MaxDevices = 12,
    [switch]$WithDsp,
    [int]$DspDelaySec = 8,
    [switch]$WithCli,
    [switch]$NoEsp,
    [switch]$ResolveEsp,
    [switch]$Help
)

$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$profilePath = Join-Path $root 'var\temp\esp32-modules.json'
$resolveScript = Join-Path $root 'scripts\resolve-esp32-modules.ps1'
$orchScript = Join-Path $root 'scripts\esp32-multi-bridge-orchestrator.ps1'

if ($Help) {
    Write-Host @'

Neiry Service Launcher
======================
Production default: Gateway + Dashboard + ESP32 multi-bridge orchestrator
(fleet HTTP default http://127.0.0.1:18888). Windows BLE CLI is NOT started
unless you pass -WithCli (debug / SDK parity).

  -KillStale        Free port 8081 + CLI lock; kills ALL node.exe (aggressive)
  -TouchDesigner    OSC splitter 7002 -> Gateway 7000 + TD 7003
  -LegacyFrameMode  GATEWAY_V2_FRAME_MODE=false
  -FrameRateHz N    Gateway frame rate (default 30)
  -WithCli          Also start apps/cli (Windows BLE / Noble) — debug only; do
                    not run alongside ESP for the same headbands (state clash).
  -NoEsp            Skip ESP fleet build + orchestrator (Gateway + Dashboard only).
  -ResolveEsp       Re-run scripts/resolve-esp32-modules.ps1 even if profile exists.
  -MaxDevices N     CLI --max-devices when -WithCli (default 12)
  -WithDsp          Start apps/dsp-engine (waits DspDelaySec for LSL from bridges)
  -DspDelaySec N    Seconds before DSP start (default 8)

ESP profile: var/temp/esp32-modules.json — auto-created via resolve-esp32-modules.ps1
when missing. Single-board debug: scripts/esp32-bridge-start.ps1 (not the fleet).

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

Write-Host "=== Neiry Service Launcher ===" -ForegroundColor Cyan
Write-Host "Root: $root" -ForegroundColor DarkGray
Write-Host "ESP fleet: $(if ($NoEsp) { 'off (-NoEsp)' } else { 'on' }) | CLI: $(if ($WithCli) { 'on (-WithCli)' } else { 'off' }) | WithDsp: $WithDsp" -ForegroundColor DarkGray

function Start-NeiryService {
    param([string]$Name, [string]$WorkingDir, [string]$Command)
    Write-Host "Starting $Name..." -ForegroundColor Green
    $fullCmd = "title Neiry $Name && cd /d `"$WorkingDir`" && $Command"
    Start-Process cmd.exe -ArgumentList "/k", $fullCmd
}

if (-not $NoEsp) {
    $tempDir = Join-Path $root 'var\temp'
    if (-not (Test-Path -LiteralPath $tempDir)) {
        New-Item -ItemType Directory -Path $tempDir -Force | Out-Null
    }

    if (-not (Test-Path -LiteralPath $profilePath) -or $ResolveEsp) {
        Write-Host "`n[ESP] Generating fleet profile (resolve-esp32-modules)..." -ForegroundColor Cyan
        if (-not (Test-Path -LiteralPath $resolveScript)) {
            Write-Error "Missing $resolveScript"
        }
        & pwsh -NoProfile -File $resolveScript
        if ($LASTEXITCODE -ne 0) {
            Write-Error "resolve-esp32-modules.ps1 failed (exit $LASTEXITCODE). Fix COM/registry per docs/ops/esp32-edge-registry.md"
        }
    } else {
        Write-Host "`n[ESP] Using existing profile: $profilePath" -ForegroundColor DarkGray
    }

    Write-Host "`n[ESP] Building esp32-bridge (dist required by orchestrator)..." -ForegroundColor Cyan
    Push-Location (Join-Path $root 'apps\esp32-bridge')
    try {
        npm run build
        if ($LASTEXITCODE -ne 0) {
            Write-Error "esp32-bridge npm run build failed (exit $LASTEXITCODE)"
        }
    } finally {
        Pop-Location
    }
}

$services = @(
    @{ Name = "Gateway"; Dir = "$root\apps\gateway"; Cmd = "$gatewayEnv && set NODE_OPTIONS=--max-old-space-size=4096 && npx tsx src/index.ts" },
    @{ Name = "Dashboard"; Dir = "$root\apps\dashboard"; Cmd = "npm run dev" }
)

Start-Sleep -Milliseconds 500
Start-NeiryService -Name $services[0].Name -WorkingDir $services[0].Dir -Command $services[0].Cmd
Start-Sleep 3
Start-NeiryService -Name $services[1].Name -WorkingDir $services[1].Dir -Command $services[1].Cmd
Start-Sleep 2

if (-not $NoEsp) {
    if (-not (Test-Path -LiteralPath $orchScript)) {
        Write-Error "Missing orchestrator: $orchScript"
    }
    $orchCmd = "pwsh -NoProfile -ExecutionPolicy Bypass -File `"$orchScript`""
    Start-NeiryService -Name "ESP Fleet" -WorkingDir $root -Command $orchCmd
    Start-Sleep 2
}

if ($WithCli) {
    Start-NeiryService -Name "CLI" -WorkingDir "$root\apps\cli" -Command $cliCmd
}

if ($WithDsp) {
    Write-Host "Waiting ${DspDelaySec}s before DSP (LSL from ESP bridges / CLI)..." -ForegroundColor DarkGray
    Start-Sleep -Seconds $DspDelaySec
    Start-NeiryService -Name "DSP" -WorkingDir "$root\apps\dsp-engine" -Command "set DSP_CONFIG=config.json && python src/main.py"
}

Write-Host "`nLaunched. Stop: .\scripts\stop-services.ps1" -ForegroundColor Green
Write-Host "  Dashboard: http://127.0.0.1:5173/  (if busy, Vite picks next port — see Neiry Dashboard window)" -ForegroundColor DarkGray
Write-Host "  Gateway:   ws://127.0.0.1:8081" -ForegroundColor DarkGray
if (-not $NoEsp) {
    Write-Host "  ESP fleet: http://127.0.0.1:18888/health (set GATEWAY_FLEET_CONTROL_URL if orchestrator picked another port)" -ForegroundColor DarkGray
}
if ($WithCli) {
    Write-Host "  WARNING: CLI + ESP both active — use different headbands or expect UI state clashes." -ForegroundColor Yellow
}
