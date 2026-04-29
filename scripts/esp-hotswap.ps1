# ESP32 <-> Windows Intel HotSwap
# Usage: .\scripts\esp-hotswap.ps1 -DeviceMac "fc:e3:27:df:34:61" -ToAdapter "windows_intel" | "esp32_c5"
param(
  [Parameter(Mandatory=$true)]
  [string]$DeviceMac,

  [Parameter(Mandatory=$true)]
  [ValidateSet("windows_intel", "esp32_c5")]
  [string]$ToAdapter,

  [string]$BridgeControlPort = "18777",
  [int]$WaitSeconds = 12
)

$ErrorActionPreference = "Stop"
$root = Join-Path $PSScriptRoot ".."
$controlUrl = "http://127.0.0.1:${BridgeControlPort}"
$hotswapPy = Join-Path $root "apps/cli/src/tools/hotswap/hotswap.py"

function Invoke-BridgeCommand($cmdJson) {
  try {
    Invoke-WebRequest -Uri "$controlUrl/command" -Method POST -Body $cmdJson -ContentType "application/json" -TimeoutSec 3 | Out-Null
    return $true
  } catch {
    Write-Warning "Bridge command failed: $($_.Exception.Message)"
    return $false
  }
}

function Test-BridgeRunning {
  try {
    $resp = Invoke-RestMethod -Uri "$controlUrl/health" -Method GET -TimeoutSec 2
    return $resp.ok -eq $true
  } catch {
    return $false
  }
}

function Stop-BridgeGraceful {
  try {
    Invoke-WebRequest -Uri "$controlUrl/shutdown" -Method POST -TimeoutSec 3 | Out-Null
    $deadline = (Get-Date).AddSeconds(8)
    while ((Get-Date) -lt $deadline) {
      if (-not (Test-BridgeRunning)) { return $true }
      Start-Sleep -Milliseconds 300
    }
  } catch {}
  return $false
}

Write-Host "=== ESP32 HotSwap ==="
Write-Host "Device: $DeviceMac -> $ToAdapter"

if ($ToAdapter -eq "windows_intel") {
  # ESP -> Windows
  Write-Host "[1/5] Sending bond.clear to ESP32..."
  if (Test-BridgeRunning) {
    $cmd = '{"id":"hotswap-bond-clear","type":"bond.clear"}'
    Invoke-BridgeCommand $cmd | Out-Null
    Start-Sleep -Seconds 2
  }

  Write-Host "[2/5] Stopping ESP32 bridge..."
  Stop-BridgeGraceful | Out-Null

  Write-Host "[3/5] Putting device in pairing mode (long press ~5s until fast blink)..."
  Write-Host "        Waiting $WaitSeconds seconds for pairing mode..."
  Start-Sleep -Seconds $WaitSeconds

  Write-Host "[4/5] Pairing with Windows Intel..."
  & python $hotswapPy pair --device $DeviceMac --adapter windows_intel

  Write-Host "[5/5] Done. Device should be connected to Windows Intel."

} else {
  # Windows -> ESP
  Write-Host "[1/5] Releasing device from Windows..."
  & python $hotswapPy disconnect --device $DeviceMac --adapter windows_intel

  Write-Host "[2/5] Removing Windows bonding..."
  & python $hotswapPy release --device $DeviceMac --adapter windows_intel

  Write-Host "[3/5] Putting device in pairing mode (long press ~5s until fast blink)..."
  Write-Host "        Waiting $WaitSeconds seconds for pairing mode..."
  Start-Sleep -Seconds $WaitSeconds

  Write-Host "[4/5] Starting ESP32 bridge..."
  & (Join-Path $root "scripts/esp32-bridge-start.ps1")

  Write-Host "[5/5] Done. Bridge should auto-connect to device."
}
