#Requires -Version 7.2
<#
.SYNOPSIS
    ESP32 Bridge Test Orchestrator — automated hard reset, bridge launch, stream validation, graceful shutdown.
    Run with: pwsh -File .\scripts\esp32-test-orchestrator.ps1 (Windows PowerShell 5.1 will refuse this script.)

.DESCRIPTION
    1. Hard-resets ESP32-C5 via esptool
    2. Launches bridge with given target MACs
    3. Polls bridge stdout log every 5s for health-monitor packets
    4. Once packets > 0, runs validate-esp32-lsl.py
    5. Gracefully shuts bridge down via POST /shutdown
    6. Returns pass/fail with SLA timing

.PARAMETER Duration
    LSL validation capture duration in seconds (default: 30).

.PARAMETER MaxDevices
    Number of devices to connect (default: 1).

.PARAMETER TargetMacs
    Comma-separated target MACs (default: c0:33:3e:e4:e5:1c).

.PARAMETER SlaSeconds
    SLA threshold for stream-start from bridge launch (default: 45).

.PARAMETER SerialPort
    ESP32 serial port (default: COM4).

.EXAMPLE
    pwsh -File .\scripts\esp32-test-orchestrator.ps1 -Duration 30 -MaxDevices 2 -TargetMacs "c0:33:3e:e4:e5:1c,fc:e3:27:df:34:61"
#>
param(
    [int]$Duration = 30,
    [int]$MaxDevices = 1,
    [string]$TargetMacs = "c0:33:3e:e4:e5:1c",
    [int]$SlaSeconds = 45,
    [string]$SerialPort = "COM4"
)

$ErrorActionPreference = "Stop"
$repoRoot = Resolve-Path (Join-Path $PSScriptRoot '..')
$bridgeDir = Join-Path $repoRoot.Path 'apps' 'esp32-bridge'
$validationScript = Join-Path $repoRoot.Path 'apps' 'cli' 'src' 'tools' 'validation' 'validate-esp32-lsl.py'
$tempDir = Join-Path $repoRoot.Path 'var' 'temp'
if (!(Test-Path $tempDir)) { New-Item -ItemType Directory -Path $tempDir -Force | Out-Null }

$logFile = Join-Path $tempDir "bridge-orchestrator.log"
$bridgeOutFile = Join-Path $tempDir "bridge-stdout.log"

function Write-Log($msg) {
    $ts = (Get-Date -Format "yyyy-MM-ddTHH:mm:ss.fff")
    $line = "[$ts] $msg"
    Write-Host $line
    Add-Content -Path $logFile -Value $line -ErrorAction SilentlyContinue
}

function Reset-Esp32 {
    Write-Log "=== Hard resetting ESP32 via esptool ==="
    $proc = Start-Process -FilePath "python" -ArgumentList @("-m","esptool","--port",$SerialPort,"--chip","esp32c5","--after","hard_reset","chip_id") `
        -PassThru -NoNewWindow -Wait
    if ($proc.ExitCode -ne 0) {
        throw "esptool hard reset failed with exit code $($proc.ExitCode)"
    }
    Start-Sleep -Seconds 2
    Write-Log "ESP32 reset complete"
}

function Start-BridgeProcess {
    param([string]$macs, [int]$maxDev)
    Write-Log "=== Starting bridge (max=$maxDev, targets=$macs) ==="
    $env:ESP32_SERIAL_PATH = $SerialPort
    $env:ESP32_AUTO_MODE = "0"
    $env:ESP32_TARGET_MACS = $macs
    $env:ESP32_MAX_DEVICES = "$maxDev"
    # Clear previous log
    if (Test-Path $bridgeOutFile) { Remove-Item $bridgeOutFile -Force }
    # Bridge reads ESP32_* from the child process environment (set on current session above).
    $proc = Start-Process -FilePath "node" -ArgumentList @("dist/index.js") `
        -WorkingDirectory (Resolve-Path $bridgeDir).Path `
        -RedirectStandardOutput $bridgeOutFile `
        -PassThru -NoNewWindow
    return $proc
}

function Wait-ForStreamStart {
    param([System.Diagnostics.Process]$proc, [int]$sla)
    Write-Log "Polling bridge stdout for packets (SLA=${sla}s)..."
    $start = Get-Date
    $lastLineRead = 0
    $streamStarted = $false
    $streamStartTime = $null
    while ($true) {
        $elapsed = ((Get-Date) - $start).TotalSeconds
        if ($proc.HasExited) {
            throw "Bridge exited unexpectedly after $([math]::Round($elapsed, 1))s"
        }
        if ($elapsed -gt $sla) {
            Write-Log "WARNING: SLA exceeded ($([math]::Round($elapsed, 1))s > ${sla}s)"
        }
        if (Test-Path $bridgeOutFile) {
            $lines = Get-Content $bridgeOutFile -ErrorAction SilentlyContinue
            if ($lines) {
                for ($i = $lastLineRead; $i -lt $lines.Count; $i++) {
                    $line = $lines[$i]
                    if ($line -match '"packets":(\d+)') {
                        $packets = [int]$matches[1]
                        if ($packets -gt 0 -and -not $streamStarted) {
                            $streamStarted = $true
                            $streamStartTime = $elapsed
                            Write-Log "STREAM STARTED; packets=$packets, elapsed=$([math]::Round($elapsed, 1))s"
                            return $streamStartTime
                        }
                    }
                }
                $lastLineRead = $lines.Count
            }
        }
        Start-Sleep -Seconds 5
    }
}

function Invoke-Validation {
    Write-Log "=== Running validate-esp32-lsl.py --duration $Duration ==="
    # Avoid Start-Process -ArgumentList with paths containing spaces (breaks argv on Windows).
    $scriptPath = (Resolve-Path -LiteralPath $validationScript).Path
    $prev = Get-Location
    try {
        Set-Location -LiteralPath $repoRoot.Path
        & python $scriptPath --duration $Duration
        $exit = $LASTEXITCODE
    } finally {
        Set-Location $prev
    }
    Write-Log "Validation exited with code $exit"
    return $exit -eq 0
}

function Stop-BridgeGraceful {
    param([System.Diagnostics.Process]$proc)
    Write-Log "=== Graceful shutdown via POST 127.0.0.1:18777/shutdown ==="
    try {
        Invoke-WebRequest -Uri "http://127.0.0.1:18777/shutdown" -Method POST -TimeoutSec 5 | Out-Null
    } catch {
        Write-Log "Shutdown request failed: $($_.Exception.Message)"
    }
    $sw = [System.Diagnostics.Stopwatch]::StartNew()
    while (-not $proc.HasExited -and $sw.Elapsed.TotalSeconds -lt 15) {
        Start-Sleep -Milliseconds 200
    }
    if (-not $proc.HasExited) {
        Write-Log "Force killing bridge PID $($proc.Id)"
        Stop-Process -Id $proc.Id -Force
    }
    Write-Log "Bridge stopped"
}

# ===== MAIN =====
$bridgeProc = $null
$overallStart = Get-Date
Write-Log "================================================"
Write-Log "ESP32 Test Orchestrator started"
Write-Log "SLA=$SlaSeconds`s, Validation=$Duration`s, MaxDevices=$MaxDevices, Targets=$TargetMacs"
Write-Log "================================================"

try {
    Reset-Esp32
    $bridgeProc = Start-BridgeProcess -macs $TargetMacs -maxDev $MaxDevices
    $streamTime = Wait-ForStreamStart -proc $bridgeProc -sla $SlaSeconds
    $slaPass = $streamTime -le $SlaSeconds
    Write-Log "SLA verdict: $($slaPass ? 'PASS' : 'FAIL') ($([math]::Round($streamTime, 1))s / $SlaSeconds`s)"

    $validationPass = Invoke-Validation

    Stop-BridgeGraceful -proc $bridgeProc

    $total = ((Get-Date) - $overallStart).TotalSeconds
    Write-Log "================================================"
    Write-Log "RESULTS: stream=$([math]::Round($streamTime, 1))s SLA=$slaPass validation=$validationPass total=$([math]::Round($total, 1))s"
    Write-Log "================================================"

    if (-not $slaPass -or -not $validationPass) {
        exit 1
    }
} catch {
    Write-Log "FATAL ERROR: $_"
    if ($bridgeProc -and -not $bridgeProc.HasExited) {
        Stop-BridgeGraceful -proc $bridgeProc
    }
    exit 1
}
