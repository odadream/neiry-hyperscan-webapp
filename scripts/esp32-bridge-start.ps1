# Single-ESP debug launcher (one COM, one bridge process, no fleet HTTP).
# Production / multi-module path: run scripts/start-services.ps1 (ESP fleet via
# esp32-multi-bridge-orchestrator.ps1 + var/temp/esp32-modules.json).

param(
  [string]$Port = "COM4",
  [string]$TargetMacs = "c0:33:3e:e4:e5:1c",
  [int]$ControlPort = 18777
)

$ErrorActionPreference = "Stop"
$root = Join-Path $PSScriptRoot ".."
$bridgeDir = Join-Path $root "apps\esp32-bridge"
$pidDir = Join-Path $root "var\temp"
$pidFile = Join-Path $pidDir "esp32-bridge.pid"
$healthUrl = "http://127.0.0.1:$ControlPort/health"

if (-not (Test-Path $pidDir)) {
  New-Item -ItemType Directory -Path $pidDir -Force | Out-Null
}

try {
  $health = Invoke-RestMethod -Uri $healthUrl -Method GET -TimeoutSec 2
  if ($health.ok -eq $true) {
    Write-Host "esp32-bridge already running on control port $ControlPort"
    exit 0
  }
} catch {
}

$cmd = @(
  "`$env:ESP32_SERIAL_PATH='$Port'",
  "`$env:ESP32_TARGET_MACS='$TargetMacs'",
  "`$env:ESP32_CONTROL_PORT='$ControlPort'",
  "`$env:ESP32_RUN_IDF_MONITOR='0'",
  "Set-Location '$bridgeDir'",
  "npm run dev"
) -join "; "

$proc = Start-Process -FilePath "powershell.exe" `
  -ArgumentList @("-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", $cmd) `
  -PassThru

$proc.Id | Set-Content -Path $pidFile -Encoding ascii
Write-Host "esp32-bridge started. PID=$($proc.Id), port=$Port, control=$ControlPort"
