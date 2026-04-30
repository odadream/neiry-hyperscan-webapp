#Requires -Version 7.2
<#
.SYNOPSIS
    Safe COM port unlock/check helper for ESP32 workflows.

.DESCRIPTION
    1) Tries graceful shutdown of esp32-bridge control server.
    2) Stops known stale orchestrator/bridge processes (targeted, not global kill).
    3) Probes COM port openability via .NET SerialPort with retries.

    This script does NOT kill unrelated user software.
#>
param(
    [string]$Port = 'COM4',
    [int]$ControlPort = 18777,
    [int]$Retries = 8,
    [int]$RetryDelayMs = 500
)

$ErrorActionPreference = 'Stop'

function Write-Info([string]$msg) {
    Write-Host "[com-guard] $msg"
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
    $patterns = @(
        'esp32-test-orchestrator.ps1',
        'apps\\esp32-bridge',
        'dist/index.js',
        'tsx src/index.ts',
        'ESP32_SERIAL_PATH',
        ' -SerialPort COM4'
    )
    $selfPid = $PID
    $candidates = Get-CimInstance Win32_Process | Where-Object {
        $_.ProcessId -ne $selfPid -and $_.CommandLine -ne $null
    }
    $killed = @()
    foreach ($p in $candidates) {
        $cmd = $p.CommandLine
        $hit = $false
        foreach ($pattern in $patterns) {
            if ($cmd -like "*$pattern*") {
                $hit = $true
                break
            }
        }
        if (-not $hit) { continue }
        try {
            Stop-Process -Id $p.ProcessId -Force -ErrorAction Stop
            $killed += "$($p.ProcessId):$($p.Name)"
        } catch {
            # Ignore race conditions (already exited).
        }
    }
    if ($killed.Count -gt 0) {
        Write-Info ("Killed stale processes: " + ($killed -join ', '))
    } else {
        Write-Info "No stale esp32 bridge/orchestrator processes found."
    }
}

function Stop-BridgeGraceful([int]$PortNum) {
    $url = "http://127.0.0.1:$PortNum/shutdown"
    try {
        Invoke-WebRequest -Uri $url -Method POST -TimeoutSec 3 | Out-Null
        Write-Info "Bridge shutdown endpoint responded."
    } catch {
        Write-Info "Bridge shutdown endpoint not reachable (ok if bridge not running)."
    }
}

Write-Info "Protocol start: graceful stop -> targeted kill -> COM probe"
Stop-BridgeGraceful -PortNum $ControlPort
Start-Sleep -Milliseconds 300
Stop-KnownEspProcesses

for ($i = 1; $i -le $Retries; $i++) {
    if (Test-ComOpen -ComPort $Port) {
        Write-Info "$Port is FREE"
        exit 0
    }
    Write-Info "$Port still busy (attempt $i/$Retries), waiting ${RetryDelayMs}ms"
    Start-Sleep -Milliseconds $RetryDelayMs
}

Write-Info "$Port is still BUSY after protocol."
Write-Info "Likely held by external process/IDE monitor outside managed bridge/orchestrator set."
exit 1

