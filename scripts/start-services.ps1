# Neiry Service Launcher - Independent Process Trees
# Each service runs in its own cmd window with its own process tree
# This avoids job-object conflicts and 300s background task timeouts

param(
    [switch]$KillStale
)

$root = "D:\YandexDisk\_ODA2\Software\LAB Neiry\neiry-hyperscan-webapp"

Write-Host "=== Neiry Service Launcher ===" -ForegroundColor Cyan
Write-Host "Root: $root" -ForegroundColor DarkGray

# ── Kill stale processes ───────────────────────────────────────────
if ($KillStale) {
    Write-Host "`nKilling stale node processes..." -ForegroundColor Yellow
    Get-Process node -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
    Start-Sleep 1
}

# Clean CLI lock file
$cliLock = "$env:TEMP\neiry-cli.pid"
if (Test-Path $cliLock) {
    Remove-Item $cliLock -Force -ErrorAction SilentlyContinue
    Write-Host "Removed stale CLI lock: $cliLock" -ForegroundColor Yellow
}

# Clean port 8081
$portConn = Get-NetTCPConnection -LocalPort 8081 -ErrorAction SilentlyContinue
if ($portConn) {
    $portConn | ForEach-Object {
        Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue
    }
    Write-Host "Freed port 8081" -ForegroundColor Yellow
    Start-Sleep 1
}

# ── Helper to start a service in its own cmd window ────────────────
function Start-NeiryService {
    param(
        [string]$Name,
        [string]$WorkingDir,
        [string]$Command
    )
    Write-Host "Starting $Name..." -ForegroundColor Green
    $title = "Neiry $Name"
    # Use cmd /k to keep window open so errors are visible
    $fullCmd = "title $title && cd /d `"$WorkingDir`" && $Command"
    Start-Process cmd.exe -ArgumentList "/k", $fullCmd
}

# ── Launch services ────────────────────────────────────────────────
Start-Sleep -Milliseconds 500
Start-NeiryService -Name "Gateway" -WorkingDir "$root\apps\gateway" -Command "npm run dev"

Start-Sleep 3
Start-NeiryService -Name "Dashboard" -WorkingDir "$root\apps\dashboard" -Command "npm run dev"

Start-Sleep 2
Start-NeiryService -Name "CLI" -WorkingDir "$root\apps\cli" -Command "npx tsx src/core/index.ts --auto --max-devices 3 --duration 999999"

Write-Host "`nAll services launched in separate windows." -ForegroundColor Green
Write-Host "Close individual windows to stop services." -ForegroundColor DarkGray
Write-Host "To restart with cleanup: .\scripts\start-services.ps1 -KillStale" -ForegroundColor Cyan
