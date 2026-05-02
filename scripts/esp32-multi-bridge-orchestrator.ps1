<#
.SYNOPSIS
    Multi-ESP32 bridge orchestrator for scaling to 12+ headbands.

.DESCRIPTION
    Reads a JSON profile defining N ESP32 modules, then launches:
    - One Python serial relay per COM port (if needed)
    - One esp32-bridge Node.js process per module with isolated env vars
    - A fleet HTTP control server for aggregated health/shutdown

    Each module gets its own:
    - ESP32_MODULE_ID (m1, m2, ...)
    - ESP32_SERIAL_PATH (COM4, COM5, ... or tcp:127.0.0.1:5555)
    - ESP32_CONTROL_PORT (18777, 18778, ...)
    - ESP32_MAX_DEVICES (default 3)

.PARAMETER ProfilePath
    Path to JSON profile file. Default: .\var\temp\esp32-modules.json

.PARAMETER Duration
    If set, auto-shutdown after N seconds (test mode).

.PARAMETER NoRelay
    Skip starting Python serial relays (assume manual or direct serial).

.PARAMETER FleetPort
    Aggregated fleet HTTP listen port (default 18888 — same as Gateway SystemMonitor).

.EXAMPLE
    # Create profile and run
    @'
    [
      {"id":"m1","serial":"COM4","relayPort":5555,"controlPort":18777,"maxDevices":3},
      {"id":"m2","serial":"COM5","relayPort":5556,"controlPort":18778,"maxDevices":3}
    ]
    '@ | Set-Content .\var\temp\esp32-modules.json

    pwsh -NoProfile -File .\scripts\esp32-multi-bridge-orchestrator.ps1 -ProfilePath .\var\temp\esp32-modules.json

.EXAMPLE
    # Test mode: auto-shutdown after 60 seconds
    pwsh -NoProfile -File .\scripts\esp32-multi-bridge-orchestrator.ps1 -Duration 60
#>
param(
    [string]$ProfilePath = (Join-Path (Join-Path (Join-Path (Join-Path $PSScriptRoot '..') 'var') 'temp') 'esp32-modules.json'),
    [int]$Duration = 0,
    [int]$FleetPort = 18888,
    [switch]$NoRelay
)

$ErrorActionPreference = 'Stop'

# ---------------------------------------------------------------------------
# Load profile
# ---------------------------------------------------------------------------
if (-not (Test-Path $ProfilePath)) {
    Write-Error "Profile not found: $ProfilePath`nCreate it first with module definitions."
}
# Ensure array: single-object JSON becomes one-element array in PS.
$raw = Get-Content $ProfilePath -Raw | ConvertFrom-Json
$modules = @($raw)

if ($modules.Count -eq 0) {
    Write-Error "Profile contains no modules."
}

Write-Host "[ORCHESTRATOR] Loaded $($modules.Count) module(s) from $ProfilePath"

# ---------------------------------------------------------------------------
# Validate COM ports
# ---------------------------------------------------------------------------
foreach ($mod in $modules) {
    if ($mod.serial -match '^COM\d+$') {
        $guard = Join-Path $PSScriptRoot 'com-port-guard.ps1'
        if (Test-Path $guard) {
            Write-Host "[ORCHESTRATOR] Checking $($mod.serial) for module $($mod.id)..."
            & pwsh -NoProfile -File $guard -Port $mod.serial -ControlPort $mod.controlPort
            if ($LASTEXITCODE -ne 0) {
                Write-Warning "Port $($mod.serial) may be held by another process. Continuing anyway..."
            }
        }
    }
}

# ---------------------------------------------------------------------------
# Start Python serial relays (if needed and not disabled)
# ---------------------------------------------------------------------------
$relayProcesses = @()
if (-not $NoRelay) {
    foreach ($mod in $modules) {
        if ($mod.serial -match '^COM\d+$' -and $mod.relayPort) {
            $relayScript = Join-Path (Join-Path (Join-Path (Join-Path (Join-Path $PSScriptRoot '..') 'apps') 'esp32-bridge') 'scripts') 'serial-relay.py'
            if (-not (Test-Path $relayScript)) {
                $relayScript = Join-Path (Join-Path (Join-Path (Join-Path $PSScriptRoot '..') 'apps') 'esp32-bridge') 'serial-relay.py'
            }
            if (Test-Path $relayScript) {
                Write-Host "[ORCHESTRATOR] Starting relay for $($mod.id) on $($mod.serial) -> TCP $($mod.relayPort)..."
                $proc = Start-Process -FilePath 'python' -ArgumentList @($relayScript, $mod.serial, $mod.relayPort) `
                    -WindowStyle Hidden -PassThru -WorkingDirectory (Get-Location)
                $relayProcesses += [PSCustomObject]@{ Id = $mod.id; Process = $proc }
                Start-Sleep -Milliseconds 500
            } else {
                Write-Warning "serial-relay.py not found. Bridge may not receive data."
            }
        }
    }
}

# ---------------------------------------------------------------------------
# Build bridge processes
# ---------------------------------------------------------------------------
$bridgeProcesses = @()
foreach ($mod in $modules) {
    $serialPath = if ($mod.relayPort) { "tcp:127.0.0.1:$($mod.relayPort)" } else { $mod.serial }
    $envVars = @{
        ESP32_SERIAL_PATH     = $serialPath
        ESP32_MODULE_ID       = $mod.id
        ESP32_CONTROL_PORT    = $mod.controlPort
        ESP32_MAX_DEVICES     = $mod.maxDevices
        ESP32_GATEWAY_URL     = if ($mod.gatewayUrl) { $mod.gatewayUrl } else { 'ws://127.0.0.1:8081' }
        ESP32_BAUD_RATE       = if ($mod.baudRate) { $mod.baudRate } else { '921600' }
        ESP32_SCAN_INTERVAL_MS = if ($mod.scanIntervalMs) { $mod.scanIntervalMs } else { '10000' }
    }
    if ($mod.targetMacs) {
        $envVars.ESP32_TARGET_MACS = $mod.targetMacs
    }

    # Build environment block
    $envBlock = $envVars.GetEnumerator() | ForEach-Object { "$($_.Key)=$($_.Value)" }

    $rootDir = Join-Path $PSScriptRoot '..'
    $bridgeDir = Join-Path (Join-Path $rootDir 'apps') 'esp32-bridge'
    $entry = Join-Path (Join-Path $bridgeDir 'src') 'index.ts'
    $tsxCli = Join-Path (Join-Path (Join-Path (Join-Path $rootDir 'node_modules') 'tsx') 'dist') 'cli.mjs'
    if (-not (Test-Path $tsxCli)) {
        $tsxCli = Join-Path (Join-Path (Join-Path (Join-Path $bridgeDir 'node_modules') 'tsx') 'dist') 'cli.mjs'
    }

    # Build env string for cmd.exe (Start-Process -Environment requires PS7)
    $envStr = ($envVars.GetEnumerator() | ForEach-Object { "set $($_.Key)=$($_.Value)" }) -join " && "
    $cmd = "$envStr && cd /d `"$bridgeDir`" && node `"$tsxCli`" `"$entry`""

    Write-Host "[ORCHESTRATOR] Starting bridge for $($mod.id) on $serialPath (control:$($mod.controlPort))..."

    $proc = Start-Process -FilePath 'cmd.exe' -ArgumentList '/k', $cmd `
        -WindowStyle Normal -PassThru

    $bridgeProcesses += [PSCustomObject]@{
        Id          = $mod.id
        Process     = $proc
        ControlPort = $mod.controlPort
        EnvVars     = $envVars
    }

    Start-Sleep -Milliseconds 800
}

# ---------------------------------------------------------------------------
# Fleet HTTP control server
# ---------------------------------------------------------------------------
$listener = [System.Net.HttpListener]::new()
$listener.Prefixes.Add("http://127.0.0.1:$FleetPort/")
try {
    $listener.Start()
    Write-Host "[ORCHESTRATOR] Fleet control server listening on http://127.0.0.1:$FleetPort"
    Write-Host "  Endpoints: /health, /shutdown, /modules"
} catch {
    Write-Error "Failed to start fleet control server on port $FleetPort`: $_"
}

function Get-FleetHealth {
    $modHealth = @()
    foreach ($bp in $bridgeProcesses) {
        try {
            $resp = Invoke-RestMethod -Uri "http://127.0.0.1:$($bp.ControlPort)/health" -TimeoutSec 2 -ErrorAction Stop
            $modHealth += [PSCustomObject]@{
                id      = $bp.Id
                port    = $bp.ControlPort
                healthy = $resp.ok
                status  = $resp.status
            }
        } catch {
            $modHealth += [PSCustomObject]@{
                id      = $bp.Id
                port    = $bp.ControlPort
                healthy = $false
                status  = $_.Exception.Message
            }
        }
    }
    return @{
        ok      = ($modHealth | Where-Object { $_.healthy }).Count -eq $bridgeProcesses.Count
        modules = $modHealth
        timestamp = [DateTimeOffset]::UtcNow.ToString('o')
    }
}

# ---------------------------------------------------------------------------
# Request handler loop
# ---------------------------------------------------------------------------
$shutdownRequested = $false
$handleRequest = {
    param($ctx)
    $req = $ctx.Request
    $res = $ctx.Response
    $path = $req.Url.LocalPath
    $method = $req.HttpMethod

    try {
        switch ($path) {
            '/health' {
                $health = Get-FleetHealth
                $body = $health | ConvertTo-Json -Depth 5
                $res.StatusCode = if ($health.ok) { 200 } else { 503 }
            }
            '/modules' {
                $body = ($bridgeProcesses | Select-Object Id, ControlPort, @{N='serialPath';E={$_.EnvVars.ESP32_SERIAL_PATH}}) | ConvertTo-Json -Depth 3
                $res.StatusCode = 200
            }
            '/shutdown' {
                if ($method -eq 'POST') {
                    Write-Host "[ORCHESTRATOR] Fleet shutdown requested. Stopping all modules..."
                    foreach ($bp in $bridgeProcesses) {
                        try {
                            Invoke-RestMethod -Uri "http://127.0.0.1:$($bp.ControlPort)/shutdown" -Method POST -TimeoutSec 5 | Out-Null
                            Write-Host "  -> $($bp.Id) shutdown accepted"
                        } catch {
                            Write-Warning "  -> $($bp.Id) shutdown failed: $_"
                            # Force kill if graceful fails
                            if (-not $bp.Process.HasExited) { $bp.Process.Kill() }
                        }
                    }
                    $shutdownRequested = $true
                    $body = '{"ok":true,"status":"shutting_down"}'
                    $res.StatusCode = 202
                } else {
                    $body = '{"error":"POST required"}'
                    $res.StatusCode = 405
                }
            }
            default {
                $body = '{"error":"not_found"}'
                $res.StatusCode = 404
            }
        }
    } catch {
        $body = "{`"error`":`"$($_.Exception.Message.Replace('"','\"'))`"}"
        $res.StatusCode = 500
    }

    $buf = [System.Text.Encoding]::UTF8.GetBytes($body)
    $res.ContentType = 'application/json'
    $res.ContentLength64 = $buf.Length
    $res.OutputStream.Write($buf, 0, $buf.Length)
    $res.Close()
}

# ---------------------------------------------------------------------------
# Main loop
# ---------------------------------------------------------------------------
$startTime = Get-Date
Write-Host "[ORCHESTRATOR] Running. Press Ctrl+C to stop or POST to /shutdown."

while (-not $shutdownRequested) {
    # Auto-shutdown in test mode
    if ($Duration -gt 0 -and ((Get-Date) - $startTime).TotalSeconds -ge $Duration) {
        Write-Host "[ORCHESTRATOR] Duration limit ($Duration s) reached. Shutting down..."
        & $handleRequest -ctx ([System.Net.HttpListenerContext]::new()) # dummy for shutdown logic
        # Actually just call shutdown directly
        foreach ($bp in $bridgeProcesses) {
            try { Invoke-RestMethod -Uri "http://127.0.0.1:$($bp.ControlPort)/shutdown" -Method POST -TimeoutSec 5 | Out-Null } catch {}
        }
        $shutdownRequested = $true
        break
    }

    $task = $listener.GetContextAsync()
    while (-not $task.IsCompleted -and -not $shutdownRequested) {
        if ($Duration -gt 0 -and ((Get-Date) - $startTime).TotalSeconds -ge $Duration) {
            $shutdownRequested = $true
            break
        }
        Start-Sleep -Milliseconds 100
    }
    if ($task.IsCompleted -and -not $shutdownRequested) {
        & $handleRequest -ctx $task.Result
    }
}

# ---------------------------------------------------------------------------
# Cleanup
# ---------------------------------------------------------------------------
Write-Host "[ORCHESTRATOR] Cleaning up..."

# Wait for bridges to exit
foreach ($bp in $bridgeProcesses) {
    if (-not $bp.Process.HasExited) {
        try { $bp.Process.WaitForExit(3000) } catch {}
        if (-not $bp.Process.HasExited) { $bp.Process.Kill() }
    }
}

# Kill relays
foreach ($rp in $relayProcesses) {
    if (-not $rp.Process.HasExited) {
        try { $rp.Process.Kill() } catch {}
    }
}

$listener.Stop()
$listener.Close()

Write-Host "[ORCHESTRATOR] All modules stopped. Bye."
