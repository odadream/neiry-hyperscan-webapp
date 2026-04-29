# ESP32 vs SDK Comparative Recorder
# Usage: .\scripts\record-esp-vs-sdk.ps1 -Mac "fc:e3:27:df:34:61" -Duration 60
param(
  [Parameter(Mandatory=$true)]
  [string]$Mac,

  [int]$Duration = 60,
  [string]$OutDir = "var\data\comparison",
  [string]$EspPort = "COM4",
  [int]$BridgeControlPort = 18777
)

$ErrorActionPreference = "Stop"
$root = Join-Path $PSScriptRoot ".."
$bridgeStart = Join-Path $root "scripts\esp32-bridge-start.ps1"
$bridgeStop = Join-Path $root "scripts\esp32-bridge-stop.ps1"
$hotswap = Join-Path $root "scripts\esp-hotswap.ps1"
$comparePy = Join-Path $root "apps\cli\src\tools\validation\compare-eeg-csv.py"
$lslRecordPy = Join-Path $root "apps\cli\src\tools\validation\lsl-eeg-recorder.py"
$sdkRecordPy = Join-Path $root "apps\cli\src\tools\validation\sdk-eeg-recorder.py"

$ts = Get-Date -Format "yyyyMMdd_HHmmss"
$espCsv = Join-Path $OutDir "esp_${Duration}s_${ts}.csv"
$sdkCsv = Join-Path $OutDir "sdk_${Duration}s_${ts}.csv"

function Ensure-Dir($path) {
  if (-not (Test-Path $path)) {
    New-Item -ItemType Directory -Path $path -Force | Out-Null
  }
}

Ensure-Dir $OutDir

Write-Host "=== ESP32 vs SDK Comparative Recording ==="
Write-Host "Device MAC: $Mac"
Write-Host "Duration: ${Duration}s"
Write-Host "Output: $OutDir"
Write-Host ""

# Step 1: Record ESP32
Write-Host "[1/6] Starting ESP32 bridge..."
& $bridgeStart -Port $EspPort -TargetMacs $Mac -ControlPort $BridgeControlPort

Write-Host "[2/6] Waiting 10s for ESP32 to connect and stream..."
Start-Sleep -Seconds 10

Write-Host "[3/6] Recording ESP32 LSL stream for ${Duration}s..."
& python $lslRecordPy --name "Neiry-ESP32*" --duration $Duration --out $espCsv

Write-Host "[4/6] Stopping ESP32 bridge..."
& $bridgeStop -ControlPort $BridgeControlPort -WaitSeconds 10

# Step 2: HotSwap to Windows
Write-Host "[5/6] HotSwapping device to Windows Intel..."
& $hotswap -DeviceMac $Mac -ToAdapter "windows_intel" -BridgeControlPort $BridgeControlPort -WaitSeconds 12

# Step 3: Record SDK
Write-Host "[6/6] Recording SDK stream for ${Duration}s..."
& python $sdkRecordPy --duration $Duration --out $sdkCsv --bipolar

# Step 4: Compare
Write-Host ""
Write-Host "=== Comparison ==="
& python $comparePy $espCsv $sdkCsv

Write-Host ""
Write-Host "Files:"
Write-Host "  ESP32: $espCsv"
Write-Host "  SDK:   $sdkCsv"
