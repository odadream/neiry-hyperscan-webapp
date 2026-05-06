<#
.SYNOPSIS
    Multi-ESP32 bridge orchestrator for scaling to 12+ headbands.

.DESCRIPTION
    Reads a JSON profile defining N ESP32 modules, then launches:
    - One Python serial relay per COM port (if needed)
    - One esp32-bridge Node.js process per module with isolated env vars
    - A fleet HTTP control server for aggregated health/shutdown

    Each module gets its own:
    - ESP32_MODULE_ID (E1, E2, ... — lab labels from docs/devices/esp32-edge-registry.json)
    - ESP32_SERIAL_PATH (COM4, COM5, ... or tcp:127.0.0.1:5570)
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
    # Generate the profile from the MAC registry (preferred):
    pwsh -NoProfile -File .\scripts\resolve-esp32-modules.ps1
    pwsh -NoProfile -File .\scripts\esp32-multi-bridge-orchestrator.ps1

.EXAMPLE
    # Or hand-write the profile (label = lab E*):
    @'
    [
      {"id":"E1","serial":"COM4","relayPort":5570,"controlPort":18777,"maxDevices":3},
      {"id":"E2","serial":"COM5","relayPort":5571,"controlPort":18778,"maxDevices":3}
    ]
    '@ | Set-Content .\var\temp\esp32-modules.json

    pwsh -NoProfile -File .\scripts\esp32-multi-bridge-orchestrator.ps1 -ProfilePath .\var\temp\esp32-modules.json

.EXAMPLE
    # Test mode: auto-shutdown after 60 seconds
    pwsh -NoProfile -File .\scripts\esp32-multi-bridge-orchestrator.ps1 -Duration 60

.NOTES
    Spawning via Start-Process: if repo path contains spaces, use -WorkingDirectory <repo>
    and pass -File / -ProfilePath as repo-relative fragments (.\scripts\... .\var\temp\...)
    so pwsh.exe receives correctly quoted argv. Absolute paths with spaces break -File.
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

# Resolve Python for Start-Process (GUI / non-interactive shells often have no PATH to python).
$pythonExe = $null
foreach ($candidate in @(
        (Get-Command python.exe -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Source -ErrorAction SilentlyContinue),
        (Get-Command python -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Source -ErrorAction SilentlyContinue)
    )) {
    if ($candidate -and (Test-Path -LiteralPath $candidate)) {
        $pythonExe = $candidate
        break
    }
}
if (-not $pythonExe) {
    $pythonExe = 'python.exe'
}
Write-Host "[ORCHESTRATOR] Python relay launcher: $pythonExe"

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
                $wd = (Get-Location).Path
                # Use ProcessStartInfo.ArgumentList so paths with spaces (e.g. "LAB Neiry") are not split by CreateProcess.
                $psi = [System.Diagnostics.ProcessStartInfo]::new()
                $psi.FileName = $pythonExe
                $psi.WorkingDirectory = $wd
                $psi.UseShellExecute = $false
                $psi.CreateNoWindow = $true
                [void]$psi.ArgumentList.Add($relayScript)
                [void]$psi.ArgumentList.Add($mod.serial)
                [void]$psi.ArgumentList.Add("$($mod.relayPort)")
                $proc = [System.Diagnostics.Process]::Start($psi)
                $relayProcesses += [PSCustomObject]@{ Id = $mod.id; Process = $proc; Port = $mod.relayPort }
                Start-Sleep -Milliseconds 800
            } else {
                Write-Warning "serial-relay.py not found. Bridge may not receive data."
            }
        }
    }
    foreach ($rp in $relayProcesses) {
        Start-Sleep -Milliseconds 300
        if ($rp.Process.HasExited) {
            Write-Warning "[ORCHESTRATOR] Relay $($rp.Id) exited early (code $($rp.Process.ExitCode)). COM busy or Python error."
        }
    }
    foreach ($rp in $relayProcesses) {
        if (-not $rp.Port) { continue }
        $ok = $false
        try {
            $c = Get-NetTCPConnection -LocalPort $rp.Port -State Listen -ErrorAction SilentlyContinue
            if ($c) { $ok = $true }
        } catch { }
        if (-not $ok) {
            Write-Warning "[ORCHESTRATOR] TCP port $($rp.Port) (relay $($rp.Id)) is not listening yet — bridge may fail to open serial."
        }
    }
    Start-Sleep -Seconds 1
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
    $tmProp = $mod.PSObject.Properties['targetMacs']
    if ($null -ne $tmProp) {
        $tm = [string]$tmProp.Value
        if ($tm.Trim().Length -gt 0) {
            $envVars.ESP32_TARGET_MACS = $tm
        } else {
            # Explicit empty allowlist (merge/partition): edge must not steal BLE ads from other bridges.
            $envVars.ESP32_FLEET_STANDBY = '1'
        }
    }

    # Build environment block
    $envBlock = $envVars.GetEnumerator() | ForEach-Object { "$($_.Key)=$($_.Value)" }

    $rootDir = Join-Path $PSScriptRoot '..'
    $bridgeDir = Join-Path (Join-Path $rootDir 'apps') 'esp32-bridge'
    $bridgeEntry = Join-Path $bridgeDir 'dist\index.js'
    if (-not (Test-Path $bridgeEntry)) {
        Write-Error @"
esp32-bridge dist missing: $bridgeEntry
Build once from repo root or apps/esp32-bridge:
  cd apps\esp32-bridge && npm run build
"@
    }

    # Build env string for cmd.exe (Start-Process -Environment requires PS7)
    $envStr = ($envVars.GetEnumerator() | ForEach-Object { "set $($_.Key)=$($_.Value)" }) -join " && "
    $cmd = "$envStr && cd /d `"$bridgeDir`" && node `"$bridgeEntry`""

    Write-Host "[ORCHESTRATOR] Starting bridge for $($mod.id) on $serialPath (control:$($mod.controlPort))..."

    $proc = Start-Process -FilePath 'cmd.exe' -ArgumentList '/k', $cmd `
        -WindowStyle Normal -PassThru

    $bridgeProcesses += [PSCustomObject]@{
        Id          = $mod.id
        Process     = $proc
        ControlPort = $mod.controlPort
        EnvVars     = $envVars
    }

    Start-Sleep -Milliseconds 1500
}

# ---------------------------------------------------------------------------
# Fleet HTTP control server
# ---------------------------------------------------------------------------
$listener = $null
$requestedFleetPort = $FleetPort
foreach ($tryPort in @($FleetPort, 18889, 18890, 18891, 18892)) {
    $l = [System.Net.HttpListener]::new()
    try {
        $l.Prefixes.Add("http://127.0.0.1:$tryPort/")
        $l.Start()
        $listener = $l
        $FleetPort = $tryPort
        if ($tryPort -ne $requestedFleetPort) {
            Write-Warning "[ORCHESTRATOR] Fleet using port $tryPort (port $requestedFleetPort unavailable — URL ACL or conflict). Set GATEWAY_FLEET_CONTROL_URL=http://127.0.0.1:$tryPort for Gateway."
        }
        break
    } catch {
        try { $l.Close() } catch { }
    }
}
if (-not $listener) {
    Write-Error "Could not bind fleet HTTP on ports $requestedFleetPort..18892. Check: netsh http show urlacl | findstr 127.0.0.1"
}
Write-Host "[ORCHESTRATOR] Fleet control server listening on http://127.0.0.1:$FleetPort"
Write-Host "  Endpoints: /health, /shutdown, /modules"

function Test-ShutdownUnreachable([System.Management.Automation.ErrorRecord]$err) {
    $msg = @($err.Exception.Message)
    if ($err.Exception.InnerException) { $msg += $err.Exception.InnerException.Message }
    $flat = ($msg -join ' ')
    # Windows RU: "конечный компьютер отверг запрос на подключение" — module control HTTP already down.
    return [bool]($flat -match 'отверг|refused|actively refused|No connection could be made|тайм-аут|timed out|Could not connect')
}

function Get-FleetHealth {
    $modHealth = @()
    foreach ($bp in $bridgeProcesses) {
        try {
            $resp = Invoke-RestMethod -Uri "http://127.0.0.1:$($bp.ControlPort)/health" -TimeoutSec 2 -ErrorAction Stop
            $modHealth += [PSCustomObject]@{
                id         = $bp.Id
                port       = $bp.ControlPort
                healthy    = $resp.ok
                status     = $resp.status
                moduleId   = $resp.moduleId
                edge       = $resp.edge
                firmware   = $resp.firmware
                gatewayCli = $resp.gateway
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
# Use script: scope so assignments inside $handleRequest update the main loop.
$script:ShutdownRequested = $false
$script:FleetShutdownDispatched = $false

function Invoke-ModuleShutdownGraceful {
    foreach ($bp in $bridgeProcesses) {
        try {
            Invoke-RestMethod -Uri "http://127.0.0.1:$($bp.ControlPort)/shutdown" -Method POST -TimeoutSec 5 | Out-Null
            Write-Host "  -> $($bp.Id) shutdown accepted"
        } catch {
            if (Test-ShutdownUnreachable $_) {
                Write-Host "  -> $($bp.Id) control port already closed (module stopped)" -ForegroundColor DarkGray
            } else {
                Write-Warning "  -> $($bp.Id) shutdown failed: $_"
                if (-not $bp.Process.HasExited) { $bp.Process.Kill() }
            }
        }
    }
}

$handleRequest = {
    param($ctx)
    $req = $ctx.Request
    $res = $ctx.Response
    $path = $req.Url.LocalPath
    $method = $req.HttpMethod
    $body = '{}'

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
                # POST without Content-Length can return 411 on http.sys; allow GET for localhost curl one-liners.
                $allowShutdown = ($method -eq 'POST') -or ($method -eq 'GET' -and $req.Url.Host -match '^(127\.0\.0\.1|localhost)$')
                if ($allowShutdown) {
                    if ($script:FleetShutdownDispatched) {
                        $body = '{"ok":true,"status":"already_shutting_down"}'
                        $res.StatusCode = 200
                    } else {
                        $script:FleetShutdownDispatched = $true
                        Write-Host "[ORCHESTRATOR] Fleet shutdown requested. Stopping all modules..."
                        Invoke-ModuleShutdownGraceful
                        $script:ShutdownRequested = $true
                        $body = '{"ok":true,"status":"shutting_down"}'
                        $res.StatusCode = 202
                    }
                } else {
                    $body = '{"error":"POST required (or GET from 127.0.0.1)"}'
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

while (-not $script:ShutdownRequested) {
    # Auto-shutdown in test mode
    if ($Duration -gt 0 -and ((Get-Date) - $startTime).TotalSeconds -ge $Duration) {
        Write-Host "[ORCHESTRATOR] Duration limit ($Duration s) reached. Shutting down..."
        if (-not $script:FleetShutdownDispatched) {
            $script:FleetShutdownDispatched = $true
            Invoke-ModuleShutdownGraceful
        }
        $script:ShutdownRequested = $true
        break
    }

    $task = $listener.GetContextAsync()
    while (-not $task.IsCompleted -and -not $script:ShutdownRequested) {
        if ($Duration -gt 0 -and ((Get-Date) - $startTime).TotalSeconds -ge $Duration) {
            Write-Host "[ORCHESTRATOR] Duration limit ($Duration s) reached. Shutting down..."
            if (-not $script:FleetShutdownDispatched) {
                $script:FleetShutdownDispatched = $true
                Invoke-ModuleShutdownGraceful
            }
            $script:ShutdownRequested = $true
            break
        }
        Start-Sleep -Milliseconds 100
    }
    if ($task.IsCompleted -and -not $script:ShutdownRequested) {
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
