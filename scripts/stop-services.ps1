# Neiry Service Stopper - Graceful + Force shutdown

param(
    [switch]$Force,
    [switch]$NoReport,
    [switch]$Help
)

if ($Help) {
    Write-Host @'

Neiry Service Stopper
=====================

Usage:
    .\stop-services.ps1 [options]

Options:
    -Force      Also kill other node.exe under the repo (not only gateway/dashboard/cli/esp32-bridge)
    -NoReport   Do not run scripts/cycle-report.ps1 on the active runId
    -Help       Show this help message

Stops cmd windows titled: Neiry Gateway, Dashboard, CLI, DSP, OSC Splitter,
ESP Fleet (multi-bridge orchestrator), then kills their process trees.

Always stops node.exe processes whose command line references this repo under
apps\gateway|dashboard|cli|esp32-bridge (no need for -Force for those).

Port fallback: listeners on 8081 / 5173–5180 (Gateway + Vite) owned by repo
node are stopped if still bound after the steps above.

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
        $null = $ps.CloseMainWindow()
    } elseif ($ps -and !$ps.HasExited) {
        Write-Host "  (no main window — will use process tree kill)" -ForegroundColor DarkGray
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
    Write-Host "`nStopping repo node processes (Gateway / Dashboard / CLI / esp32-bridge):" -ForegroundColor Yellow
    foreach ($proc in $nodeProcs) {
        $procId = $proc.ProcessId
        $snippet = $proc.CommandLine.Substring(0, [Math]::Min(120, $proc.CommandLine.Length))
        Write-Host "  PID $procId`: $snippet..." -ForegroundColor DarkGray
        Stop-ProcessTree -ProcessId $procId
    }
    Write-Host "`nStopped $(@($nodeProcs).Count) node process tree(s)." -ForegroundColor Green
} else {
    Write-Host "`nNo matching repo node processes (after cmd cleanup)." -ForegroundColor DarkGray
}

# Fallback: Gateway / Vite sometimes survive as listen PIDs not matched above (npx path quirks).
$listenPorts = @(8081, 5173, 5174, 5175, 5176, 5177, 5178, 5179, 5180)
foreach ($lp in $listenPorts) {
    $conns = @(Get-NetTCPConnection -LocalPort $lp -State Listen -ErrorAction SilentlyContinue)
    foreach ($c in $conns) {
        $ownPid = [int]$c.OwningProcess
        if ($ownPid -le 0) { continue }
        try {
            $wp = Get-CimInstance Win32_Process -Filter "ProcessId=$ownPid" -ErrorAction Stop
        } catch { continue }
        if ($wp.Name -ne 'node.exe') { continue }
        $cl = [string]$wp.CommandLine
        if ($cl -notlike "*$root*") { continue }
        Write-Host "Stopping listener PID $ownPid (port $lp)..." -ForegroundColor Yellow
        Stop-ProcessTree -ProcessId $ownPid
    }
}

if ($Force) {
    $looseNodes = @(Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object {
            $_.Name -eq 'node.exe' -and
            $_.CommandLine -like "*$root*" -and
            $_.CommandLine -notmatch '\\apps\\(gateway|dashboard|cli|esp32-bridge)' -and
            $_.CommandLine -notmatch '/apps/(gateway|dashboard|cli|esp32-bridge)'
        })
    if ($looseNodes.Count -gt 0) {
        Write-Host "`n-Force: stopping $($looseNodes.Count) other node.exe under repo..." -ForegroundColor Yellow
        foreach ($p in $looseNodes) {
            Stop-ProcessTree -ProcessId $p.ProcessId
        }
    }
}

Write-Host "`nNeiry stop pass complete (cmd + app nodes + port listeners$(if ($Force) { ' + -Force loose nodes' }))." -ForegroundColor Green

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

# Cycle wrapper: stamp cycle.end, optionally render report, clear current.json.
$cycleCurrent = Join-Path $root 'var\logs\cycle\current.json'
if (Test-Path -LiteralPath $cycleCurrent) {
    try {
        $cur = Get-Content -LiteralPath $cycleCurrent -Raw | ConvertFrom-Json
        $runId = $cur.runId
        $cycleDir = $cur.cycleDir
        if ($runId -and (Test-Path -LiteralPath $cycleDir)) {
            $endLine = [ordered]@{
                ts = [int64]([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds())
                runId = $runId
                source = 'orchestrator'
                kind = 'cycle.end'
                step = $null
                data = @{ note = 'stop-services.ps1' }
            } | ConvertTo-Json -Depth 4 -Compress
            Add-Content -LiteralPath (Join-Path $cycleDir 'ui.jsonl') -Value $endLine -Encoding utf8

            if (-not $NoReport) {
                $reportScript = Join-Path $root 'scripts\cycle-report.ps1'
                if (Test-Path -LiteralPath $reportScript) {
                    Write-Host "`nRendering cycle report ($runId)..." -ForegroundColor Cyan
                    & pwsh -NoProfile -File $reportScript -RunId $runId
                } else {
                    Write-Host "`nSkipping report — $reportScript not found yet." -ForegroundColor DarkYellow
                }
            }
        }
    } catch {
        Write-Host "Cycle wrap-up failed: $_" -ForegroundColor DarkYellow
    }
    Remove-Item -LiteralPath $cycleCurrent -Force -ErrorAction SilentlyContinue
}

Write-Host "`nDone." -ForegroundColor Green
