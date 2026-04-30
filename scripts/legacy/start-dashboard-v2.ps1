# DEPRECATED (2026-04-26): This script has been moved to scripts/legacy/.
# Reason: Functionality fully covered by .\scripts\start-services.ps1.
# Use instead: .\scripts\start-services.ps1
#
# Start Neiry Dashboard v2.0 - Gateway + Dashboard
# Requires: Node.js, Python with pylsl

param(
  [switch]$Build,
  [switch]$NoGateway,
  [switch]$NoDashboard
)

$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent

function Start-Gateway {
  Write-Host "[START] Gateway (WebSocket 8081)..." -ForegroundColor Cyan
  $proc = Start-Process -FilePath "cmd.exe" -ArgumentList "/c","npm","run","dev" -WorkingDirectory "$root\apps\gateway" -PassThru -NoNewWindow
  return $proc
}

function Start-Dashboard {
  Write-Host "[START] Dashboard (Vite dev server)..." -ForegroundColor Cyan
  $proc = Start-Process -FilePath "cmd.exe" -ArgumentList "/c","npm","run","dev" -WorkingDirectory "$root\apps\dashboard" -PassThru -NoNewWindow
  return $proc
}

# Build if requested
if ($Build) {
  Write-Host "[BUILD] Building packages..." -ForegroundColor Yellow
  & npm run build:core
  & npm run build:gateway
}

# Start services
$gateway = $null
$dashboard = $null

try {
  if (-not $NoGateway) {
    $gateway = Start-Gateway
    Start-Sleep -Seconds 2
  }
  if (-not $NoDashboard) {
    $dashboard = Start-Dashboard
  }

  Write-Host ""
  Write-Host "[OK] Neiry Dashboard v2.0 is running!" -ForegroundColor Green
  Write-Host "     Gateway:   ws://localhost:8081" -ForegroundColor Gray
  Write-Host "     Dashboard: http://localhost:5173" -ForegroundColor Gray
  Write-Host ""
  Write-Host "Press Ctrl+C to stop all services." -ForegroundColor Yellow

  # Wait for interrupt
  while ($true) {
    Start-Sleep -Seconds 1
    if ($gateway -and $gateway.HasExited) {
      Write-Host "[WARN] Gateway exited unexpectedly" -ForegroundColor Red
      break
    }
    if ($dashboard -and $dashboard.HasExited) {
      Write-Host "[WARN] Dashboard exited unexpectedly" -ForegroundColor Red
      break
    }
  }
} finally {
  Write-Host ""
  Write-Host "[STOP] Shutting down..." -ForegroundColor Yellow
  if ($gateway) { Stop-Process -Id $gateway.Id -Force -ErrorAction SilentlyContinue }
  if ($dashboard) { Stop-Process -Id $dashboard.Id -Force -ErrorAction SilentlyContinue }
}
