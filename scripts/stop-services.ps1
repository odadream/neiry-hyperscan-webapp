# Neiry Service Stopper — Graceful + Force shutdown

param(
    [switch]$Force
)

Write-Host "=== Neiry Service Stopper ===" -ForegroundColor Cyan

# Find and close Neiry service windows first (graceful Ctrl+C equivalent)
$neiryProcs = Get-Process | Where-Object { $_.MainWindowTitle -match "Neiry (Gateway|Dashboard|CLI)" }
foreach ($proc in $neiryProcs) {
    Write-Host "Closing window: $($proc.MainWindowTitle) (PID $($proc.Id))" -ForegroundColor Yellow
    # Send WM_CLOSE to the window
    $proc.CloseMainWindow() | Out-Null
}

# Wait a moment for graceful shutdown
Start-Sleep 2

# Check for remaining node processes in our directories
$root = "D:\YandexDisk\_ODA2\Software\LAB Neiry\neiry-hyperscan-webapp"
$nodeProcs = Get-WmiObject Win32_Process | Where-Object {
    $_.ProcessName -eq "node.exe" -and
    $_.CommandLine -like "*$root*"
}

if ($nodeProcs) {
    Write-Host "`nRemaining node processes found:" -ForegroundColor Yellow
    foreach ($proc in $nodeProcs) {
        Write-Host "  PID $($proc.ProcessId): $($proc.CommandLine.Substring(0, [Math]::Min(80, $proc.CommandLine.Length)))..." -ForegroundColor DarkGray
        if ($Force) {
            Stop-Process -Id $proc.ProcessId -Force -ErrorAction SilentlyContinue
        }
    }
    if (-not $Force) {
        Write-Host "`nRe-run with -Force to kill remaining processes." -ForegroundColor Cyan
    } else {
        Write-Host "`nAll remaining processes force-killed." -ForegroundColor Green
    }
} else {
    Write-Host "`nAll Neiry services stopped." -ForegroundColor Green
}

# Also kill python LSL bridges
$pythonProcs = Get-WmiObject Win32_Process | Where-Object {
    $_.ProcessName -eq "python.exe" -and
    $_.CommandLine -like "*lsl-bridge*"
}
if ($pythonProcs) {
    Write-Host "`nStopping LSL bridge processes..." -ForegroundColor Yellow
    foreach ($proc in $pythonProcs) {
        Stop-Process -Id $proc.ProcessId -Force -ErrorAction SilentlyContinue
    }
}

# Clean CLI lock
$cliLock = "$env:TEMP\neiry-cli.pid"
if (Test-Path $cliLock) {
    Remove-Item $cliLock -Force -ErrorAction SilentlyContinue
    Write-Host "Removed CLI lock file." -ForegroundColor Yellow
}

Write-Host "`nDone." -ForegroundColor Green
