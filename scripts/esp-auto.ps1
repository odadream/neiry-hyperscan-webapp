param(
  [string]$Port = "COM4",
  [string]$TargetMacs = "c0:33:3e:e4:e5:1c",
  [switch]$NoMonitor
)

$env:ESP32_AUTO_MODE = "1"
$env:ESP32_SERIAL_PATH = $Port
$env:ESP32_TARGET_MACS = $TargetMacs
$env:ESP32_RUN_IDF_MONITOR = if ($NoMonitor) { "0" } else { "1" }

Write-Host "Starting ESP auto mode on $Port for $TargetMacs"
Set-Location (Join-Path $PSScriptRoot "..\apps\esp32-bridge")
npm run dev
