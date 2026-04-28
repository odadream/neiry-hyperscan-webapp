# Neiry Service Stopper — Graceful + Force shutdown

param(
    [switch]$Force,
    [switch]$Help
)

# ── Help ───────────────────────────────────────────────────────────
if ($Help) {
    Write-Host @"

Neiry Service Stopper
=====================

Usage:
    .\stop-services.ps1 [options]

Options:
    -Force    Force-kill any remaining processes after graceful close
    -Help     Show this help message

Behavior:
    1. Gracefully closes cmd windows (WM_CLOSE)
    2. Kills cmd.exe process trees (cmd + child node processes)
    3. Kills remaining node processes in project directory
    4. Kills python LSL bridge processes
    5. Cleans CLI lock file

Examples:
    .\stop-services.ps1        # graceful stop
    .\stop-services.ps1 -Force # force kill everything

"@ -ForegroundColor Cyan
    exit 0
}

Write-Host "=== Neiry Service Stopper ===" -ForegroundColor Cyan

$root = "D:\YandexDisk\_ODA2\Software\LAB Neiry\neiry-hyperscan-webapp"

# ── Helper: recursively kill a process and all its descendants ──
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

# ── Phase 1: Find Neiry cmd.exe processes by CommandLine ──
$neiryCmdProcs = Get-CimInstance Win32_Process | Where-Object {
    $_.Name -eq "cmd.exe" -and
    $_.CommandLine -match "title Neiry (Gateway|Dashboard|CLI|OSC Splitter)"
}

# Also catch any cmd.exe launched from our root directory (fallback)
$rootCmdProcs = Get-CimInstance Win32_Process | Where-Object {
    $_.Name -eq "cmd.exe" -and
    $_.CommandLine -like "*$root*"
}

# Merge and deduplicate by PID
$allCmdProcs = @($neiryCmdProcs) + @($rootCmdProcs) | Sort-Object ProcessId -Unique

# ── Phase 2: Graceful close ──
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

# ── Phase 3: Tree-kill each cmd.exe and all its children ──
foreach ($proc in $allCmdProcs) {
    $procId = $proc.ProcessId
    $ps = Get-Process -Id $procId -ErrorAction SilentlyContinue
    if ($ps -and !$ps.HasExited) {
        Write-Host "Killing process tree for PID $procId" -ForegroundColor Red
        Stop-ProcessTree -ProcessId $procId
    }
}

Start-Sleep 1

# ── Phase 4: Kill any remaining node processes in our directories ──
$nodeProcs = Get-CimInstance Win32_Process | Where-Object {
    $_.Name -eq "node.exe" -and
    $_.CommandLine -like "*$root*"
}

if ($nodeProcs) {
    Write-Host "`nRemaining node processes found:" -ForegroundColor Yellow
    foreach ($proc in $nodeProcs) {
        $procId = $proc.ProcessId
        Write-Host "  PID $procId`: $($proc.CommandLine.Substring(0, [Math]::Min(80, $proc.CommandLine.Length)))..." -ForegroundColor DarkGray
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

# ── Phase 5: Also kill python LSL bridges and osc-splitter ──
$pythonProcs = Get-CimInstance Win32_Process | Where-Object {
    $_.Name -eq "python.exe" -and
    ($_.CommandLine -like "*lsl-bridge*" -or $_.CommandLine -like "*osc-splitter*")
}
if ($pythonProcs) {
    Write-Host "`nStopping Python bridge/splitter processes..." -ForegroundColor Yellow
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
