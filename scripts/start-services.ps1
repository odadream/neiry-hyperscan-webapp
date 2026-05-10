# Neiry Service Launcher — production path: Gateway + Dashboard + ESP32 fleet (orchestrator).
# Optional: Windows BLE CLI (debug parity), TouchDesigner OSC splitter, DSP Engine.

param(
    [switch]$KillStale,
    [switch]$TouchDesigner,
    [switch]$LegacyFrameMode,
    [int]$FrameRateHz = 30,
    [int]$MaxDevices = 12,
    [switch]$WithDsp,
    [int]$DspDelaySec = 8,
    [switch]$WithCli,
    [switch]$NoEsp,
    [switch]$ResolveEsp,
    [switch]$ApplyHeadsetPartition,
    [switch]$NoCycle,
    [string]$CycleTag = '',
    [switch]$NewCycle,
    [switch]$Help
)

$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$profilePath = Join-Path $root 'var\temp\esp32-modules.json'
$resolveScript = Join-Path $root 'scripts\resolve-esp32-modules.ps1'
$mergePartitionScript = Join-Path $root 'scripts\merge-esp32-target-partition.ps1'
$orchScript = Join-Path $root 'scripts\esp32-multi-bridge-orchestrator.ps1'

if ($Help) {
    Write-Host @'

Neiry Service Launcher
======================
Production default: Gateway + Dashboard + ESP32 multi-bridge orchestrator
(fleet HTTP default http://127.0.0.1:18888). Windows BLE CLI is NOT started
unless you pass -WithCli (debug / SDK parity).

  -KillStale        Stop prior Neiry stack only (Neiry cmd windows + repo-scoped
                    node on apps/gateway|dashboard|cli|esp32-bridge); does NOT kill
                    other node.exe (Cursor, VS Code, global tools).
  -TouchDesigner    OSC splitter 7002 -> Gateway 7000 + TD 7003
  -LegacyFrameMode  GATEWAY_V2_FRAME_MODE=false
  -FrameRateHz N    Gateway frame rate (default 30)
  -WithCli          Also start apps/cli (Windows BLE / Noble) — debug only; do
                    not run alongside ESP for the same headbands (state clash).
  -NoEsp            Skip ESP fleet build + orchestrator (Gateway + Dashboard only).
  -ResolveEsp       Re-run scripts/resolve-esp32-modules.ps1 even if profile exists.
  -ApplyHeadsetPartition
                    After profile is ready, merge docs/devices/esp32-lab-headset-partition.json
                    into targetMacs (fleet lab: avoids multi-bridge connect storms).
  -MaxDevices N     CLI --max-devices when -WithCli (default 12)
  -WithDsp          Start apps/dsp-engine (waits DspDelaySec for LSL from bridges).
                    Also sets GATEWAY_OSC_PORT=7000 so Gateway matches dsp-engine config.
  -DspDelaySec N    Seconds before DSP start (default 8)
  -NoCycle          Skip the debug cycle wrapper (no NEIRY_RUN_ID, no cycle log dir)
  -CycleTag <name>  Free-form tag stored in run.json (e.g. "esp3-fleet-test")
  -NewCycle         Debug only: ignore existing var/logs/cycle/current.json and
                    allocate a fresh runId (default: reuse active cycle if present)

ESP profile: var/temp/esp32-modules.json — auto-created via resolve-esp32-modules.ps1
when missing. Single-board debug: scripts/esp32-bridge-start.ps1 (not the fleet).

'@ -ForegroundColor Cyan
    exit 0
}

if ($KillStale) {
    Write-Host "`nStopping prior Neiry processes (repo-scoped — safe for Cursor/IDE)..." -ForegroundColor Yellow

    function Stop-NeiryProcessTree([int]$ProcessId) {
        $children = Get-CimInstance Win32_Process -Filter "ParentProcessId = $ProcessId" -ErrorAction SilentlyContinue
        foreach ($child in $children) {
            Stop-NeiryProcessTree -ProcessId $child.ProcessId
        }
        $proc = Get-Process -Id $ProcessId -ErrorAction SilentlyContinue
        if ($proc -and !$proc.HasExited) {
            Stop-Process -Id $ProcessId -Force -ErrorAction SilentlyContinue
        }
    }

    $neiryCmdProcs = Get-CimInstance Win32_Process | Where-Object {
        $_.Name -eq 'cmd.exe' -and
        $_.CommandLine -match 'title Neiry (Gateway|Dashboard|CLI|OSC Splitter|DSP|ESP Fleet)'
    }
    foreach ($proc in @($neiryCmdProcs | Sort-Object ProcessId -Unique)) {
        Write-Host "  Killing Neiry cmd PID $($proc.ProcessId)" -ForegroundColor DarkGray
        Stop-NeiryProcessTree -ProcessId $proc.ProcessId
    }
    Start-Sleep 1

    $nodeProcs = Get-CimInstance Win32_Process | Where-Object {
        $_.Name -eq 'node.exe' -and
        $_.CommandLine -like "*$root*" -and
        (
            $_.CommandLine -match '\\apps\\(gateway|dashboard|cli|esp32-bridge)' -or
            $_.CommandLine -match '/apps/(gateway|dashboard|cli|esp32-bridge)'
        )
    }
    foreach ($proc in $nodeProcs) {
        $snip = $proc.CommandLine.Substring(0, [Math]::Min(100, $proc.CommandLine.Length))
        Write-Host "  Killing repo node PID $($proc.ProcessId): $snip..." -ForegroundColor DarkGray
        Stop-NeiryProcessTree -ProcessId $proc.ProcessId
    }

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
            Write-Host "  Freeing listener port $lp (PID $ownPid)" -ForegroundColor DarkGray
            Stop-NeiryProcessTree -ProcessId $ownPid
        }
    }

    Start-Sleep 1
}

$cliLock = "$env:TEMP\neiry-cli.pid"
if (Test-Path $cliLock) {
    Remove-Item $cliLock -Force -ErrorAction SilentlyContinue
    Write-Host "Removed stale CLI lock: $cliLock" -ForegroundColor Yellow
}

$portConn = Get-NetTCPConnection -LocalPort 8081 -ErrorAction SilentlyContinue
if ($portConn) {
    $freed = $false
    foreach ($c in $portConn) {
        $ownPid = [int]$c.OwningProcess
        if ($ownPid -le 0) { continue }
        try {
            $wp = Get-CimInstance Win32_Process -Filter "ProcessId=$ownPid" -ErrorAction Stop
        } catch { continue }
        $cl = [string]$wp.CommandLine
        if ($wp.Name -eq 'node.exe' -and $cl -like "*$root*") {
            Stop-Process -Id $ownPid -Force -ErrorAction SilentlyContinue
            $freed = $true
        }
    }
    if ($freed) {
        Write-Host "Freed port 8081 (repo-scoped node)" -ForegroundColor Yellow
        Start-Sleep 1
    } elseif ($portConn) {
        Write-Host "Port 8081 still in use by a non-Neiry process; not killing (avoid IDE breakage)." -ForegroundColor DarkYellow
    }
}

if ($TouchDesigner) {
    Write-Host "`n[TD] OSC splitter..." -ForegroundColor Cyan
    $splitterCmd = "title Neiry OSC Splitter && cd /d `"$root`" && python apps/cli/src/tools/development/osc-splitter.py --listen-port 7002 --forward 127.0.0.1:7000 127.0.0.1:7003"
    Start-Process cmd.exe -ArgumentList "/k", $splitterCmd
    Start-Sleep 2
}

$frameMode = if ($LegacyFrameMode) { "false" } else { "true" }
$gatewayEnv = "set GATEWAY_V2_FRAME_MODE=$frameMode && set GATEWAY_FRAME_RATE_HZ=$FrameRateHz"
# DSP `config.json` uses osc.gateway_port 7000; align Gateway listener (default 7002 is legacy/TD path).
if ($TouchDesigner -or $WithDsp) { $gatewayEnv += " && set GATEWAY_OSC_PORT=7000" }
# `td.frame.v1.sync` must use the same metric name DSP emits (see apps/dsp-engine config `sync.metrics`).
if ($WithDsp) { $gatewayEnv += " && set GATEWAY_TD_FRAME_SYNC_METRIC=rhythm_match" }
if ($WithCli) { $gatewayEnv += " && set GATEWAY_SCAN_USES_CLI=1" }

# Cycle (debug) wrapper: single runId stamped onto every spawned process via env.
$runId = ''
$cycleDir = ''
if (-not $NoCycle) {
    $cycleRoot = Join-Path $root 'var\logs\cycle'
    if (-not (Test-Path -LiteralPath $cycleRoot)) {
        New-Item -ItemType Directory -Path $cycleRoot -Force | Out-Null
    }
    $currentPath = Join-Path $cycleRoot 'current.json'

    $reuseCycle = $false
    if (-not $NewCycle -and (Test-Path -LiteralPath $currentPath)) {
        try {
            $cj = Get-Content -LiteralPath $currentPath -Raw | ConvertFrom-Json
            $candRun = [string]$cj.runId
            $candDir = [string]$cj.cycleDir
            if ($candRun -and $candDir -and (Test-Path -LiteralPath $candDir)) {
                $runId = $candRun
                $cycleDir = $candDir
                $reuseCycle = $true
                Write-Host "Cycle: reusing existing runId=$runId dir=$cycleDir" -ForegroundColor DarkGray
            }
        }
        catch {
            Write-Warning "Ignoring unreadable cycle current.json: $_"
        }
    }

    if (-not $reuseCycle) {
        $runId = "cycle-$((Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH-mm-ssZ'))"
        $cycleDir = Join-Path $cycleRoot $runId
        if (-not (Test-Path -LiteralPath $cycleDir)) {
            New-Item -ItemType Directory -Path $cycleDir -Force | Out-Null
        }
    }

    $runJsonPath = Join-Path $cycleDir 'run.json'
    $prevManifest = $null
    if ($reuseCycle -and (Test-Path -LiteralPath $runJsonPath)) {
        try {
            $prevManifest = Get-Content -LiteralPath $runJsonPath -Raw | ConvertFrom-Json
        }
        catch {
            $prevManifest = $null
        }
    }

    $startedAt = (Get-Date).ToUniversalTime().ToString('o')
    if ($reuseCycle -and $prevManifest -and $prevManifest.startedAt) {
        $startedAt = [string]$prevManifest.startedAt
    }

    $effectiveTag = [string]$CycleTag
    if (-not $effectiveTag -and $reuseCycle -and $prevManifest -and $null -ne $prevManifest.tag) {
        $effectiveTag = [string]$prevManifest.tag
    }

    $manualProfile = $false
    if ($reuseCycle -and $prevManifest -and $prevManifest.profile -and $null -ne $prevManifest.profile.manual) {
        $manualProfile = [bool]$prevManifest.profile.manual
    }

    $manifest = [ordered]@{
        runId = $runId
        startedAt = $startedAt
        tag = $effectiveTag
        profile = [ordered]@{
            manual = $manualProfile
            withCli = [bool]$WithCli
            noEsp = [bool]$NoEsp
            withDsp = [bool]$WithDsp
            touchDesigner = [bool]$TouchDesigner
            frameMode = $frameMode
            frameRateHz = $FrameRateHz
            maxDevices = $MaxDevices
        }
        env = $( $ge = @{
                GATEWAY_V2_FRAME_MODE = $frameMode
                GATEWAY_FRAME_RATE_HZ = $FrameRateHz
            }
            if ($WithCli) { $ge['GATEWAY_SCAN_USES_CLI'] = '1' }
            if ($TouchDesigner -or $WithDsp) { $ge['GATEWAY_OSC_PORT'] = '7000' }
            $ge )
        repoRoot = $root
    }
    $manifest | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath $runJsonPath -Encoding utf8

    $current = [ordered]@{
        runId = $runId
        startedAt = $startedAt
        tag = $effectiveTag
        cycleDir = $cycleDir
    }
    $current | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath $currentPath -Encoding utf8

    $env:NEIRY_RUN_ID = $runId
    $env:NEIRY_CYCLE_DIR = $cycleDir
    $gatewayEnv += " && set NEIRY_RUN_ID=$runId && set NEIRY_CYCLE_DIR=$cycleDir"
}

$cliCmd = "npx tsx src/core/index.ts --auto --max-devices $MaxDevices --duration 999999"

Write-Host "=== Neiry Service Launcher ===" -ForegroundColor Cyan
Write-Host "Root: $root" -ForegroundColor DarkGray
Write-Host "ESP fleet: $(if ($NoEsp) { 'off (-NoEsp)' } else { 'on' }) | CLI: $(if ($WithCli) { 'on (-WithCli)' } else { 'off' }) | WithDsp: $WithDsp" -ForegroundColor DarkGray
if ($runId) {
    Write-Host "Cycle: runId=$runId  dir=$cycleDir" -ForegroundColor DarkGray
}

function Start-NeiryService {
    param([string]$Name, [string]$WorkingDir, [string]$Command)
    Write-Host "Starting $Name..." -ForegroundColor Green
    # Pass NEIRY_RUN_ID / NEIRY_CYCLE_DIR into every spawned cmd window so
    # health-reporter, esp32-bridge, dsp-engine etc. tag their JSONL.
    $envPrefix = ''
    if ($runId) {
        $envPrefix = "set NEIRY_RUN_ID=$runId && set NEIRY_CYCLE_DIR=$cycleDir && "
    }
    $fullCmd = "title Neiry $Name && cd /d `"$WorkingDir`" && $envPrefix$Command"
    Start-Process cmd.exe -ArgumentList "/k", $fullCmd
}

if (-not $NoEsp) {
    $tempDir = Join-Path $root 'var\temp'
    if (-not (Test-Path -LiteralPath $tempDir)) {
        New-Item -ItemType Directory -Path $tempDir -Force | Out-Null
    }

    if (-not (Test-Path -LiteralPath $profilePath) -or $ResolveEsp) {
        Write-Host "`n[ESP] Generating fleet profile (resolve-esp32-modules)..." -ForegroundColor Cyan
        if (-not (Test-Path -LiteralPath $resolveScript)) {
            Write-Error "Missing $resolveScript"
        }
        & pwsh -NoProfile -File $resolveScript
        if ($LASTEXITCODE -ne 0) {
            Write-Error "resolve-esp32-modules.ps1 failed (exit $LASTEXITCODE). Fix COM/registry per docs/ops/esp32-edge-registry.md"
        }
    } else {
        Write-Host "`n[ESP] Using existing profile: $profilePath" -ForegroundColor DarkGray
    }

    if ($ApplyHeadsetPartition) {
        if (-not (Test-Path -LiteralPath $mergePartitionScript)) {
            Write-Error "Missing $mergePartitionScript"
        }
        Write-Host "`n[ESP] Applying headset MAC partition (merge-esp32-target-partition)..." -ForegroundColor Cyan
        & pwsh -NoProfile -File $mergePartitionScript -ProfilePath $profilePath
        if ($LASTEXITCODE -ne 0) {
            Write-Error "merge-esp32-target-partition.ps1 failed (exit $LASTEXITCODE)"
        }
    }

    Write-Host "`n[ESP] Building esp32-bridge (dist required by orchestrator)..." -ForegroundColor Cyan
    Push-Location (Join-Path $root 'apps\esp32-bridge')
    try {
        npm run build
        if ($LASTEXITCODE -ne 0) {
            Write-Error "esp32-bridge npm run build failed (exit $LASTEXITCODE)"
        }
    } finally {
        Pop-Location
    }
}

$services = @(
    @{ Name = "Gateway"; Dir = "$root\apps\gateway"; Cmd = "$gatewayEnv && set NODE_OPTIONS=--max-old-space-size=4096 && npx tsx src/index.ts" },
    @{ Name = "Dashboard"; Dir = "$root\apps\dashboard"; Cmd = "npm run dev" }
)

Start-Sleep -Milliseconds 500
Start-NeiryService -Name $services[0].Name -WorkingDir $services[0].Dir -Command $services[0].Cmd
Start-Sleep 3
Start-NeiryService -Name $services[1].Name -WorkingDir $services[1].Dir -Command $services[1].Cmd
Start-Sleep 2

if (-not $NoEsp) {
    if (-not (Test-Path -LiteralPath $orchScript)) {
        Write-Error "Missing orchestrator: $orchScript"
    }
    $orchCmd = "pwsh -NoProfile -ExecutionPolicy Bypass -File `"$orchScript`""
    Start-NeiryService -Name "ESP Fleet" -WorkingDir $root -Command $orchCmd
    Start-Sleep 2
}

if ($WithCli) {
    Start-NeiryService -Name "CLI" -WorkingDir "$root\apps\cli" -Command $cliCmd
}

if ($WithDsp) {
    Write-Host "Waiting ${DspDelaySec}s before DSP (LSL from ESP bridges / CLI)..." -ForegroundColor DarkGray
    Start-Sleep -Seconds $DspDelaySec
    # Longer LSL resolve window: fleet can finish registering outlets just after DspDelaySec.
    Start-NeiryService -Name "DSP" -WorkingDir "$root\apps\dsp-engine" -Command "set DSP_CONFIG=config.json && set DSP_CONNECT_TIMEOUT=35 && python src/main.py"
}

Write-Host "`nLaunched. Stop: .\scripts\stop-services.ps1" -ForegroundColor Green
if ($runId) {
    Write-Host "  Cycle log: $cycleDir" -ForegroundColor DarkGray
    Write-Host "  Operator notes: pwsh -NoProfile -File .\scripts\note.ps1 -Step A6 -Text '...'" -ForegroundColor DarkGray
}
Write-Host "  Dashboard: http://127.0.0.1:5173/  (if busy, Vite picks next port — see Neiry Dashboard window)" -ForegroundColor DarkGray
Write-Host "  Gateway:   ws://127.0.0.1:8081" -ForegroundColor DarkGray
if (-not $NoEsp) {
    Write-Host "  ESP fleet: http://127.0.0.1:18888/health (set GATEWAY_FLEET_CONTROL_URL if orchestrator picked another port)" -ForegroundColor DarkGray
}
if ($WithCli) {
    Write-Host "  WARNING: CLI + ESP both active — use different headbands or expect UI state clashes." -ForegroundColor Yellow
}
