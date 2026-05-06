#Requires -Version 7.2
<#
.SYNOPSIS
    Safe COM port unlock/check helper for ESP32 workflows (single or fleet).

.DESCRIPTION
    1) POST /shutdown on each bridge control port (graceful).
    2) Stops known stale orchestrator/bridge/relay processes (targeted, not global kill).
    3) Probes each local COM (COM*) with .NET SerialPort + retries.

    This script does NOT kill unrelated user software.

    Modes (first match wins):
    - **Fleet (recommended):** `-UseProfile` reads `var/temp/esp32-modules.json` (from
      `scripts/resolve-esp32-modules.ps1`) and frees every `serial` = COM* plus that row's `controlPort`.
    - **Explicit list:** `-ComPorts COM4,COM5,COM8` and optional `-ControlPorts 18777,18778,18779`
      (same length as COM list, or one value repeated, or omitted → `-ControlPort` for all).
    - **Legacy single:** `-Port COM4` `-ControlPort 18777` (default).

    Use -ListComProcesses to print WMI matches for project patterns (no kill, exit 0).

.EXAMPLE
    pwsh -NoProfile -File .\scripts\com-port-guard.ps1 -UseProfile

.EXAMPLE
    pwsh -NoProfile -File .\scripts\com-port-guard.ps1 -ComPorts COM4,COM5,COM8 -ControlPorts 18777,18778,18779

.EXAMPLE
    pwsh -NoProfile -File .\scripts\com-port-guard.ps1 -Port COM4 -ControlPort 18777
#>
param(
    # Legacy single COM (used when -ComPorts / -UseProfile not set).
    [string]$Port = 'COM4',
    [int]$ControlPort = 18777,
    # Comma-separated COM list (e.g. COM4,COM5,COM8). Overrides -Port for probing when set.
    [string]$ComPorts = '',
    # Comma-separated control HTTP ports matching -ComPorts order (optional).
    [string]$ControlPorts = '',
    # JSON profile from resolve-esp32-modules / orchestrator (array of modules).
    [string]$ProfilePath = '',
    [switch]$UseProfile,
    [int]$Retries = 8,
    [int]$RetryDelayMs = 500,
    [switch]$ListComProcesses
)

$ErrorActionPreference = 'Stop'

$RepoRoot = Split-Path -Parent $PSScriptRoot
if (-not $ProfilePath) {
    $ProfilePath = Join-Path $RepoRoot 'var\temp\esp32-modules.json'
}

$script:ProjectComProcessPatterns = @(
    'serial-relay.py',
    'esp32-test-orchestrator.ps1',
    'esp32-multi-bridge-orchestrator.ps1',
    'esp32-bridge',
    'tsx src/index.ts',
    'ESP32_SERIAL_PATH',
    'idf.py monitor'
)

function Write-Info([string]$msg) {
    Write-Host "[com-guard] $msg"
}

# PIDs from this process up to the session root — never kill these in Stop-KnownEspProcesses.
# When esp32-multi-bridge-orchestrator.ps1 spawns `pwsh -File com-port-guard.ps1`, the guard's
# $PID differs from the orchestrator's; without this, the guard matched and killed the parent
# pwsh whose command line contains esp32-multi-bridge-orchestrator.ps1.
function Get-AncestorProcessIds {
    $set = [System.Collections.Generic.HashSet[int]]::new()
    $cur = $PID
    $guard = 0
    while ($cur -gt 0 -and $guard++ -lt 128) {
        [void]$set.Add($cur)
        try {
            $wi = Get-CimInstance Win32_Process -Filter "ProcessId=$cur" -ErrorAction Stop
            $ppid = [int]$wi.ParentProcessId
            if ($ppid -le 0) { break }
            if ($set.Contains($ppid)) { break }
            $cur = $ppid
        } catch {
            break
        }
    }
    return $set
}

function Get-ProjectComProcessMatches {
    $selfPid = $PID
    $out = [System.Collections.Generic.List[object]]::new()
    foreach ($proc in Get-CimInstance Win32_Process | Where-Object {
            $_.ProcessId -ne $selfPid -and $null -ne $_.CommandLine
        }) {
        $cmd = $proc.CommandLine
        foreach ($pattern in $script:ProjectComProcessPatterns) {
            if ($cmd -like "*$pattern*") {
                $out.Add([PSCustomObject]@{
                        ProcessId   = $proc.ProcessId
                        Name        = $proc.Name
                        CommandLine = $cmd
                        Pattern     = $pattern
                    })
                break
            }
        }
    }
    return $out
}

function Show-ProjectComProcesses {
    Write-Info 'Processes matching project COM/serial patterns (WMI CommandLine):'
    $rows = @(Get-ProjectComProcessMatches | Sort-Object ProcessId -Unique)
    if ($rows.Count -eq 0) {
        Write-Info '(none)'
        return
    }
    foreach ($r in $rows) {
        Write-Host "  PID=$($r.ProcessId) $($r.Name)  [matched: $($r.Pattern)]"
        Write-Host "    $($r.CommandLine)"
        Write-Host ''
    }
}

function Test-ComOpen([string]$ComPort) {
    try {
        $sp = [System.IO.Ports.SerialPort]::new($ComPort, 921600)
        $sp.ReadTimeout = 200
        $sp.WriteTimeout = 200
        $sp.Open()
        $sp.Close()
        return $true
    } catch {
        return $false
    }
}

function Stop-KnownEspProcesses {
    param([string[]]$SerialPortComs)
    $selfPid = $PID
    $ancestorIds = Get-AncestorProcessIds
    $tokens = [System.Collections.Generic.List[string]]::new()
    foreach ($c in $SerialPortComs) {
        if ($c -match '^COM\d+$') {
            [void]$tokens.Add(" -SerialPort $c")
        }
    }
    $candidates = Get-CimInstance Win32_Process | Where-Object {
        $_.ProcessId -ne $selfPid -and $null -ne $_.CommandLine
    }
    $killed = @()
    foreach ($p in $candidates) {
        # CIM returns UInt32; HashSet[int].Contains(UInt32) can be false without cast.
        if ($ancestorIds.Contains([int]$p.ProcessId)) {
            continue
        }
        $cmd = $p.CommandLine
        $hit = $false
        foreach ($pattern in $script:ProjectComProcessPatterns) {
            if ($cmd -like "*$pattern*") {
                $hit = $true
                break
            }
        }
        if (-not $hit) {
            foreach ($tok in $tokens) {
                if ($cmd -like "*$tok*") {
                    $hit = $true
                    break
                }
            }
        }
        if (-not $hit) { continue }
        try {
            Stop-Process -Id $p.ProcessId -Force -ErrorAction Stop
            $killed += "$($p.ProcessId):$($p.Name)"
        } catch {
        }
    }
    if ($killed.Count -gt 0) {
        Write-Info ("Killed stale processes: " + ($killed -join ', '))
    } else {
        Write-Info "No stale esp32 bridge/orchestrator/relay processes found."
    }
}

function Stop-BridgeGraceful([int]$PortNum) {
    $url = "http://127.0.0.1:$PortNum/shutdown"
    try {
        Invoke-WebRequest -Uri $url -Method POST -TimeoutSec 3 | Out-Null
        Write-Info "Bridge shutdown http://127.0.0.1:$PortNum/shutdown responded."
    } catch {
        Write-Info "Bridge shutdown $PortNum not reachable (ok if bridge not running)."
    }
}

function Get-GuardWorkList {
    $items = [System.Collections.Generic.List[hashtable]]::new()

    if ($UseProfile) {
        if (-not (Test-Path -LiteralPath $ProfilePath)) {
            throw "UseProfile set but profile not found: $ProfilePath`nRun: pwsh -NoProfile -File .\scripts\resolve-esp32-modules.ps1"
        }
        $raw = Get-Content -LiteralPath $ProfilePath -Raw | ConvertFrom-Json
        foreach ($m in @($raw)) {
            $ser = [string]$m.serial
            $ctl = [int]$m.controlPort
            if (-not $ctl) { $ctl = $ControlPort }
            $items.Add(@{ Serial = $ser; Control = $ctl })
        }
        if ($items.Count -eq 0) {
            throw "Profile has no modules: $ProfilePath"
        }
        return $items
    }

    $clist = @(
        $ComPorts.Split(',', [System.StringSplitOptions]::RemoveEmptyEntries) |
            ForEach-Object { $_.Trim() } |
            Where-Object { $_ }
    )
    if ($clist.Count -gt 0) {
        $tlist = @(
            $ControlPorts.Split(',', [System.StringSplitOptions]::RemoveEmptyEntries) |
                ForEach-Object { $_.Trim() } |
                Where-Object { $_ }
        )
        for ($i = 0; $i -lt $clist.Count; $i++) {
            $c = $clist[$i]
            $ctl = $ControlPort
            if ($tlist.Count -eq $clist.Count) {
                $ctl = [int]$tlist[$i]
            } elseif ($tlist.Count -eq 1) {
                $ctl = [int]$tlist[0]
            } elseif ($tlist.Count -gt $i) {
                $ctl = [int]$tlist[$i]
            }
            $items.Add(@{ Serial = $c; Control = $ctl })
        }
        return $items
    }

    $items.Add(@{ Serial = $Port; Control = $ControlPort })
    return $items
}

if ($ListComProcesses) {
    Show-ProjectComProcesses
    exit 0
}

$work = @(Get-GuardWorkList)

# Unique control ports (graceful shutdown once each).
$controlSeen = @{}
foreach ($w in $work) {
    $cp = [int]$w.Control
    if (-not $controlSeen.ContainsKey($cp)) {
        $controlSeen[$cp] = $true
    }
}

$comForKill = [System.Collections.Generic.List[string]]::new()
foreach ($w in $work) {
    $s = [string]$w.Serial
    if ($s -match '^COM\d+$') {
        [void]$comForKill.Add($s)
    }
}

Write-Info "Work items: $($work.Count) module(s); COM probes: $($comForKill.Count); control ports: $($controlSeen.Keys -join ', ')"
Write-Info "Protocol start: graceful stop (each control) -> targeted kill -> COM probe(s)"

foreach ($cp in ($controlSeen.Keys | Sort-Object)) {
    Stop-BridgeGraceful -PortNum $cp
}
Start-Sleep -Milliseconds 300

Stop-KnownEspProcesses -SerialPortComs @($comForKill)

$comProbeList = @($comForKill | Select-Object -Unique)
if ($comProbeList.Count -eq 0) {
    Write-Info "No local COM* in profile/list (e.g. all tcp:) — graceful + process cleanup done."
    exit 0
}

$allFree = $false
for ($i = 1; $i -le $Retries; $i++) {
    $busy = [System.Collections.Generic.List[string]]::new()
    foreach ($com in $comProbeList) {
        if (-not (Test-ComOpen -ComPort $com)) {
            [void]$busy.Add($com)
        }
    }
    if ($busy.Count -eq 0) {
        $allFree = $true
        break
    }
    Write-Info "Still busy: $($busy -join ', ') (attempt $i/$Retries), waiting ${RetryDelayMs}ms"
    Start-Sleep -Milliseconds $RetryDelayMs
}

if ($allFree) {
    foreach ($com in $comProbeList) {
        Write-Info "$com is FREE"
    }
    exit 0
}

Write-Info "Still BUSY after protocol: $($comProbeList -join ', ')"
Write-Info "Run with -ListComProcesses for project WMI matches; other holders: IDE monitor, PuTTY, etc."
Write-Info "Tip: build profile with resolve-esp32-modules.ps1 then: -UseProfile"
exit 1
