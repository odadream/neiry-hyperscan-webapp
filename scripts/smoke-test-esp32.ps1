# ESP32 Smoke Test — quick validation of one-device EEG stream
# Usage: .\scripts\smoke-test-esp32.ps1 -Mac "fc:e3:27:df:34:61" -Duration 60
param(
  [string]$Mac = "fc:e3:27:df:34:61",
  [int]$Duration = 60,
  [string]$Port = "COM4",
  [int]$BridgeControlPort = 18777
)

$ErrorActionPreference = "Stop"
$root = Join-Path $PSScriptRoot ".."
$bridgeStart = Join-Path $root "scripts\esp32-bridge-start.ps1"
$bridgeStop = Join-Path $root "scripts\esp32-bridge-stop.ps1"
$validatePy = Join-Path $root "apps\cli\src\tools\validation\validate-esp32-lsl.py"

Write-Host "=== ESP32 Smoke Test ==="
Write-Host "Device: $Mac | Duration: ${Duration}s | Port: $Port"
Write-Host ""

Write-Host "[1/3] Starting bridge..."
& $bridgeStart -Port $Port -TargetMacs $Mac -ControlPort $BridgeControlPort

Write-Host "[2/3] Waiting 10s for connect + stream..."
Start-Sleep -Seconds 10

Write-Host "[3/3] Validating LSL stream for ${Duration}s..."
& python $validatePy --duration $Duration

Write-Host ""
Write-Host "Stopping bridge..."
& $bridgeStop -ControlPort $BridgeControlPort -WaitSeconds 10

Write-Host "Smoke test complete."
