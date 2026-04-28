param(
  [int]$ControlPort = 18777,
  [int]$WaitSeconds = 8
)

$ErrorActionPreference = "Stop"
$root = Join-Path $PSScriptRoot ".."
$pidFile = Join-Path $root "var\temp\esp32-bridge.pid"
$shutdownUrl = "http://127.0.0.1:$ControlPort/shutdown"
$healthUrl = "http://127.0.0.1:$ControlPort/health"

function Test-Health {
  param([string]$Url)
  try {
    $resp = Invoke-RestMethod -Uri $Url -Method GET -TimeoutSec 2
    return ($resp.ok -eq $true)
  } catch {
    return $false
  }
}

if (Test-Health -Url $healthUrl) {
  Write-Host "Requesting graceful shutdown on control port $ControlPort..."
  try {
    Invoke-WebRequest -Uri $shutdownUrl -Method POST -UseBasicParsing -TimeoutSec 3 | Out-Null
  } catch {
    Write-Warning "Control endpoint shutdown request failed: $($_.Exception.Message)"
  }
}

$deadline = (Get-Date).AddSeconds($WaitSeconds)
while ((Get-Date) -lt $deadline) {
  if (-not (Test-Health -Url $healthUrl)) {
    Write-Host "esp32-bridge stopped gracefully."
    if (Test-Path $pidFile) { Remove-Item $pidFile -Force }
    exit 0
  }
  Start-Sleep -Milliseconds 300
}

if (Test-Path $pidFile) {
  $pidText = (Get-Content $pidFile -ErrorAction SilentlyContinue | Select-Object -First 1).Trim()
  if ($pidText -match '^\d+$') {
    try {
      Stop-Process -Id ([int]$pidText) -ErrorAction Stop
      Write-Warning "Graceful shutdown timed out; process $pidText stopped."
    } catch {
      Write-Warning "Failed to stop PID ${pidText}: $($_.Exception.Message)"
    }
  }
  Remove-Item $pidFile -Force -ErrorAction SilentlyContinue
}
