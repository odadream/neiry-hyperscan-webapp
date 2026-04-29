# ESP32 Soak Test — run bridge for N minutes and monitor stream health
# Usage: .\scripts\soak-test-esp32.ps1 -Mac "fc:e3:27:df:34:61" -DurationMin 30
param(
  [Parameter(Mandatory=$true)]
  [string]$Mac,

  [int]$DurationMin = 30,
  [string]$EspPort = "COM4",
  [int]$BridgeControlPort = 18777
)

$ErrorActionPreference = "Stop"
$root = Join-Path $PSScriptRoot ".."
$bridgeStart = Join-Path $root "scripts\esp32-bridge-start.ps1"
$bridgeStop = Join-Path $root "scripts\esp32-bridge-stop.ps1"
$monitorPy = Join-Path $root "apps\cli\src\tools\validation\long-term-monitor.py"

$durationSec = $DurationMin * 60

Write-Host "=== ESP32 Soak Test ==="
Write-Host "Device: $Mac"
Write-Host "Duration: ${DurationMin} minutes (${durationSec}s)"
Write-Host ""

Write-Host "[1/3] Starting ESP32 bridge..."
& $bridgeStart -Port $EspPort -TargetMacs $Mac -ControlPort $BridgeControlPort

Write-Host "[2/3] Waiting 10s for connection..."
Start-Sleep -Seconds 10

Write-Host "[3/3] Starting LSL monitor for ${durationSec}s..."
try {
  & python $monitorPy --source "esp32" --duration $durationSec
} finally {
  Write-Host ""
  Write-Host "Stopping bridge..."
  & $bridgeStop -ControlPort $BridgeControlPort -WaitSeconds 10
}

Write-Host "Soak test complete. Check var/logs/esp32-bridge/ for diagnostic summary."
