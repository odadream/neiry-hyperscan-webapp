# Neiry Service Stopper - Graceful + Force shutdown

param(
    [switch]$Force,
    [switch]$Help
)

if ($Help) {
    Write-Host @'

Neiry Service Stopper
=====================

Usage:
    .\stop-services.ps1 [options]

Options:
    -Force    Force-kill any remaining node/python after graceful close
    -Help     Show this help message

Stops cmd windows titled: Neiry Gateway, Dashboard, CLI, DSP, OSC Splitter,
ESP Fleet (multi-bridge orchestrator).
Then node.exe tied to apps\gateway|dashboard|cli|esp32-bridge under repo.
Then python lsl-bridge / osc-splitter / dsp-engine under repo.

'@ -ForegroundColor Cyan
    exit 0
}

Write-Host "=== Neiry Service Stopper ===" -ForegroundColor Cyan

$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path

function Stop-ProcessTree([int]$ProcessId) {
    $children = Get-CimInstance Win32_Process -Filter "ParentProcessId = $ProcessId" -ErrorAction SilentlyContinue
    foreach ($child in $children) {
        Stop-ProcessTree -ProcessId $child.ProcessId
    }
    $proc = Get-Process -Id $ProcessId -ErrorAction SilentlyContinue
    if ($proc -and !$proc.HasExited) {
        Stop-Process -Id $ProcessId -Force -ErrorAction SilentlyContinue
    }
}

$neiryCmdProcs = Get-CimInstance Win32_Process | Where-Object {
    $_.Name -eq "cmd.exe" -and
    $_.CommandLine -match "title Neiry (Gateway|Dashboard|CLI|OSC Splitter|DSP|ESP Fleet)"
}

$allCmdProcs = @($neiryCmdProcs) | Sort-Object ProcessId -Unique

foreach ($proc in $allCmdProcs) {
    $procId = $proc.ProcessId
    $cmdLine = $proc.CommandLine
    $titleMatch = [regex]::Match($cmdLine, "title (Neiry [\w\s]+)")
    $title = if ($titleMatch.Success) { $titleMatch.Groups[1].Value } else { "Neiry service" }

    Write-Host "Closing: $title (PID $procId)" -ForegroundColor Yellow
    $ps = Get-Process -Id $procId -ErrorAction SilentlyContinue
    if ($ps -and !$ps.HasExited -and $ps.MainWindowHandle -ne 0) {
        $ps.CloseMainWindow() | Out-Null
    }
}

Start-Sleep 2

foreach ($proc in $allCmdProcs) {
    $procId = $proc.ProcessId
    $ps = Get-Process -Id $procId -ErrorAction SilentlyContinue
    if ($ps -and !$ps.HasExited) {
        Write-Host "Killing process tree for PID $procId" -ForegroundColor Red
        Stop-ProcessTree -ProcessId $procId
    }
}

Start-Sleep 1

$nodeProcs = Get-CimInstance Win32_Process | Where-Object {
    $_.Name -eq "node.exe" -and
    $_.CommandLine -like "*$root*" -and
    (
        $_.CommandLine -match '\\apps\\(gateway|dashboard|cli|esp32-bridge)' -or
        $_.CommandLine -match '/apps/(gateway|dashboard|cli|esp32-bridge)'
    )
}

if ($nodeProcs) {
    Write-Host "`nRemaining node processes found:" -ForegroundColor Yellow
    foreach ($proc in $nodeProcs) {
        $procId = $proc.ProcessId
        $snippet = $proc.CommandLine.Substring(0, [Math]::Min(120, $proc.CommandLine.Length))
        Write-Host "  PID $procId`: $snippet..." -ForegroundColor DarkGray
        if ($Force) {
            Stop-Process -Id $procId -Force -ErrorAction SilentlyContinue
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

$pythonProcs = Get-CimInstance Win32_Process | Where-Object {
    $_.Name -match '^(python|pythonw)\.exe$' -and
    $_.CommandLine -like "*$root*" -and
    (
        $_.CommandLine -like "*lsl-bridge*" -or
        $_.CommandLine -like "*osc-splitter*" -or
        $_.CommandLine -like "*dsp-engine*"
    )
}
if ($pythonProcs) {
    Write-Host "`nStopping Python bridge/splitter/DSP processes..." -ForegroundColor Yellow
    foreach ($proc in $pythonProcs) {
        Stop-Process -Id $proc.ProcessId -Force -ErrorAction SilentlyContinue
    }
}

$cliLock = "$env:TEMP\neiry-cli.pid"
if (Test-Path $cliLock) {
    Remove-Item $cliLock -Force -ErrorAction SilentlyContinue
    Write-Host "Removed CLI lock file." -ForegroundColor Yellow
}

Write-Host "`nDone." -ForegroundColor Green
