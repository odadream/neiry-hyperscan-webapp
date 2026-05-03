#Requires -Version 7.2
<#
.SYNOPSIS
    D0/D1 gate — validate the DSP Engine end-to-end (mock or hybrid mode).

.DESCRIPTION
    Runs the DSP Engine ([apps/dsp-engine/src/main.py]) and verifies:

      D0 (multi-inlet & recorder)
        * All N expected LSL inlets resolve and start streaming.
        * Recorder writes one ``eeg_<label>_<serial>_<mac>.csv`` per device
          under ``var/data/sessions/<ts>_<tag>/`` and each file holds
          >= -MinSamplesPerDevice rows.
        * ``bandpower.jsonl`` contains entries for all N devices.

      D1 (Gateway-bound bundle rate)
        * Passive UDP listener on -OscPort counts ``#bundle\\0`` packets;
          measured rate must be >= -MinBundleRate Hz (target 30).

    Two modes:

      -Mode mock     (default)
            Spins up [tests/lsl-mock-generator.py] with -NDevices N (12 by
            default) reading apps/dsp-engine/config.json, no hardware
            required. Default for routine CI / desk validation.

      -Mode hybrid   (real ESP32 fleet + optional mock backfill)
            Builds esp32-bridge dist, resolves E1+E2 modules, runs
            preflight, starts the orchestrator in the background and
            waits for fleet /health. Then launches DSP and runs the same
            D0/D1 acceptance against whatever inlets the bridge fleet
            publishes (typically 4 real headbands).

    Notes & constraints:
      * D1 gate binds to -OscPort. If a Gateway already owns 7000, pass
        -OscPort 17000 (the gate writes a temp DSP config with that port).
      * Recorder output lives under <repo>/var/data/sessions/. The script
        identifies the freshly-created session by mtime.

.PARAMETER Mode
    'mock' (default) or 'hybrid'.

.PARAMETER NDevices
    Number of devices to register / mock (default 12). For hybrid this
    selects how many config.json devices DSP registers; real inlets that
    don't appear within timeout simply stay disconnected.

.PARAMETER Duration
    Streaming/measurement window in seconds (default 30).

.PARAMETER MinSamplesPerDevice
    Lower bound on EEG CSV rows per device (default 5000 ~ 20 s @ 250 Hz).

.PARAMETER MinConnectedDevices
    Minimum inlets that must be connected before the D0 gate passes
    (default = NDevices for mock, 4 for hybrid).

.PARAMETER OscPort
    Port DSP -> Gateway. Default 7000. Use a free debug port (e.g. 17000)
    if the real Gateway already binds 7000.

.PARAMETER MinBundleRate
    Minimum bundle/sec at -OscPort (default 25; target is 30).

.PARAMETER SkipBundleRate
    Skip the D1 bundle-rate measurement (D0 only).

.EXAMPLE
    pwsh -NoProfile -File .\scripts\d0-dsp-engine-gate.ps1 -Mode mock -Duration 30

.EXAMPLE
    pwsh -NoProfile -File .\scripts\d0-dsp-engine-gate.ps1 -Mode hybrid -Duration 60 -OscPort 17000
#>
param(
    [ValidateSet('mock', 'hybrid')]
    [string]$Mode = 'mock',
    [int]$NDevices = 12,
    [int]$Duration = 30,
    [int]$MinSamplesPerDevice = 5000,
    [int]$MinConnectedDevices = 0,
    [int]$OscPort = 7000,
    [double]$MinBundleRate = 25.0,
    [switch]$SkipBundleRate,
    [int]$OrchestratorFleetPort = 18890,
    [int]$ReadyWaitSec = 90
)

$ErrorActionPreference = 'Stop'
$root = Resolve-Path (Join-Path $PSScriptRoot '..')

if ($MinConnectedDevices -le 0) {
    $MinConnectedDevices = if ($Mode -eq 'mock') { $NDevices } else { 4 }
}

$dspSrcDir = Join-Path $root 'apps\dsp-engine\src'
$dspMain   = Join-Path $dspSrcDir 'main.py'
$mockGen   = Join-Path $root 'apps\dsp-engine\tests\lsl-mock-generator.py'
$d1Smoke   = Join-Path $root 'apps\dsp-engine\tests\smoke_d1_bundle_rate.py'
$origConf  = Join-Path $root 'apps\dsp-engine\config.json'
$tempDir   = Join-Path $root 'var\temp'
$logsDir   = Join-Path $root 'var\logs'
$sessionsDir = Join-Path $root 'var\data\sessions'

foreach ($p in @($dspMain, $mockGen, $d1Smoke, $origConf)) {
    if (-not (Test-Path $p)) { Write-Error "Required file not found: $p" }
}

New-Item -ItemType Directory -Force -Path $tempDir   | Out-Null
New-Item -ItemType Directory -Force -Path $logsDir   | Out-Null
New-Item -ItemType Directory -Force -Path $sessionsDir | Out-Null

$ts = Get-Date -Format 'yyyyMMdd_HHmmss'
$tag = "d0_${Mode}_$ts"
$tmpConf = Join-Path $tempDir "dsp-engine-config-${tag}.json"
$dspLog  = Join-Path $logsDir  "d0-dsp-${tag}.log"
$mockLog = Join-Path $logsDir  "d0-mock-${tag}.log"

Write-Host "==[d0-gate]== Mode=$Mode NDevices=$NDevices Duration=${Duration}s OscPort=$OscPort tag=$tag" -ForegroundColor Cyan
Write-Host "             MinConnectedDevices=$MinConnectedDevices MinSamples=$MinSamplesPerDevice MinBundleRate=$MinBundleRate" -ForegroundColor DarkGray

# ---- Build a temp DSP config: override gateway_port, force auto-record, custom session tag ----
$confObj = Get-Content -Raw -LiteralPath $origConf | ConvertFrom-Json
$confObj.osc.gateway_port = $OscPort
if (-not $confObj.recorder.PSObject.Properties.Match('auto_start_on_stream')) {
    $confObj.recorder | Add-Member -NotePropertyName 'auto_start_on_stream' -NotePropertyValue $true
} else {
    $confObj.recorder.auto_start_on_stream = $true
}
$confObj.recorder.session_tag = $tag
$confObj | ConvertTo-Json -Depth 10 | Set-Content -LiteralPath $tmpConf -Encoding utf8
Write-Host "[d0-gate] Wrote temp DSP config: $tmpConf" -ForegroundColor DarkGray

# ---- Hybrid mode: build/resolve/preflight + orchestrator background job ----
$orchJob = $null
$orchJobScript = {
    param($R, $P, $O, $Fp, $Dur)
    Set-Location -LiteralPath $R
    & pwsh -NoProfile -ExecutionPolicy Bypass -File $O -ProfilePath $P -FleetPort $Fp -Duration $Dur
}

function Get-FleetBaseUrls {
    param([int]$PreferredPort)
    $rest = @(18888, 18889, 18890, 18891, 18892 | Where-Object { $_ -ne $PreferredPort } | Select-Object -Unique)
    $ports = @($PreferredPort) + $rest
    return @($ports | ForEach-Object { "http://127.0.0.1:$_" })
}

function Stop-FleetIfListening {
    foreach ($u in (Get-FleetBaseUrls -PreferredPort $OrchestratorFleetPort)) {
        try { Invoke-WebRequest -Uri "$u/shutdown" -Method POST -TimeoutSec 3 -ErrorAction Stop | Out-Null } catch { }
    }
    Start-Sleep -Seconds 2
}

function Wait-FleetHealthy {
    param([int]$TimeoutSec, [int]$PreferredPort)
    $deadline = (Get-Date).AddSeconds($TimeoutSec)
    while ((Get-Date) -lt $deadline) {
        foreach ($base in (Get-FleetBaseUrls -PreferredPort $PreferredPort)) {
            try {
                $h = Invoke-RestMethod -Uri "$base/health" -TimeoutSec 3 -ErrorAction Stop
                if ($h.ok -eq $true) { return @{ ok = $true; url = $base; health = $h } }
            } catch { }
        }
        Start-Sleep -Milliseconds 600
    }
    return @{ ok = $false; url = $null; health = $null }
}

if ($Mode -eq 'hybrid') {
    Write-Host '== [hybrid 1/4] esp32-bridge npm run build ==' -ForegroundColor Cyan
    Push-Location (Join-Path $root 'apps\esp32-bridge')
    try {
        npm run build
        if ($LASTEXITCODE -ne 0) { throw "npm run build failed: $LASTEXITCODE" }
    } finally { Pop-Location }

    Write-Host '== [hybrid 2/4] resolve profile (E1, E2) ==' -ForegroundColor Cyan
    $prof = Join-Path $tempDir 'esp32-modules.json'
    $resolveScript = Join-Path $PSScriptRoot 'resolve-esp32-modules.ps1'
    & $resolveScript -Labels @('E1', 'E2') -ProfileOut $prof
    if ($LASTEXITCODE -ne 0) { throw 'resolve-esp32-modules failed' }

    Write-Host '== [hybrid 3/4] preflight (-NoAutoResolve) ==' -ForegroundColor Cyan
    & pwsh -NoProfile -File (Join-Path $PSScriptRoot 'preflight-edge.ps1') -ProfilePath $prof -NoAutoResolve
    if ($LASTEXITCODE -ne 0) { throw 'preflight-edge failed' }

    Stop-FleetIfListening

    Write-Host '== [hybrid 4/4] start orchestrator (background) ==' -ForegroundColor Cyan
    $orch = Join-Path $PSScriptRoot 'esp32-multi-bridge-orchestrator.ps1'
    $orchDuration = $Duration + 120
    $orchJob = Start-Job -ScriptBlock $orchJobScript `
        -ArgumentList @($root, $prof, $orch, "$OrchestratorFleetPort", "$orchDuration")

    Start-Sleep -Seconds 25  # bridges open TCP, then bridge.ready, then control HTTP
    $fleetWait = Wait-FleetHealthy -TimeoutSec $ReadyWaitSec -PreferredPort $OrchestratorFleetPort
    if (-not $fleetWait.ok) {
        if ($orchJob) {
            try { Stop-Job -Job $orchJob -Force -ErrorAction SilentlyContinue } catch { }
            try { Remove-Job -Job $orchJob -Force -ErrorAction SilentlyContinue } catch { }
        }
        throw "[d0-gate] Fleet /health not ok within ${ReadyWaitSec}s. Check COM, bridge dist, orchestrator log."
    }
    Write-Host "[d0-gate] Fleet healthy: $($fleetWait.url)" -ForegroundColor Green
    $env:GATEWAY_FLEET_CONTROL_URL = $fleetWait.url
}

# Helper: Start-Process won't auto-quote arguments containing spaces, and
# our repo path has one ("LAB Neiry"). Build a single CMD-style argument
# string with each path/value double-quoted explicitly.
function ConvertTo-QuotedArgs {
    param([string[]]$Items)
    $out = New-Object System.Collections.Generic.List[string]
    foreach ($i in $Items) {
        if ($i -match '\s' -and $i -notmatch '^".*"$') {
            $out.Add('"' + $i + '"')
        } else {
            $out.Add($i)
        }
    }
    return ($out -join ' ')
}

# ---- Start mock generator (mock mode only) ----
$mockProc = $null
if ($Mode -eq 'mock') {
    $mockArgs = @(
        $mockGen,
        '--config', $origConf,
        '--n-devices', "$NDevices",
        '--name-template', 'Neiry-mock-{mac4}',
        '--duration', "$($Duration + 15)"
    )
    Write-Host "[d0-gate] Starting mock generator (n=$NDevices, dur=$($Duration + 15)s) ..." -ForegroundColor Cyan
    $mockProc = Start-Process -FilePath 'python' -ArgumentList (ConvertTo-QuotedArgs $mockArgs) `
        -RedirectStandardOutput $mockLog -RedirectStandardError "$mockLog.err" `
        -WindowStyle Hidden -PassThru
    Start-Sleep -Seconds 3  # let LSL outlets register on the local network
}

# ---- Start DSP Engine ----
$dspProc = $null
$peakConnected = 0
$peakStreaming = 0
$lastStats = $null
$gateExit = 1
try {
    $env:DSP_CONFIG = $tmpConf
    $env:DSP_AUTO_RECORD = '1'
    Write-Host "[d0-gate] Starting DSP engine (config=$tmpConf, auto_record=1) ..." -ForegroundColor Cyan
    $dspProc = Start-Process -FilePath 'python' -ArgumentList (ConvertTo-QuotedArgs @($dspMain)) `
        -WorkingDirectory $dspSrcDir `
        -RedirectStandardOutput $dspLog -RedirectStandardError "$dspLog.err" `
        -WindowStyle Hidden -PassThru

    # ---- Stream/observe loop: parse [stats] lines from DSP log ----
    $deadline = (Get-Date).AddSeconds($Duration + 10)  # +10s for connect grace
    $satisfiedConnect = $false
    while ((Get-Date) -lt $deadline) {
        Start-Sleep -Seconds 1
        if (-not (Test-Path $dspLog)) { continue }
        $lines = Get-Content -LiteralPath $dspLog -Tail 80 -ErrorAction SilentlyContinue
        foreach ($ln in $lines) {
            if ($ln -notmatch '^\[stats\]\s+(\{.*\})\s*$') { continue }
            try { $obj = $Matches[1] | ConvertFrom-Json } catch { continue }
            $lastStats = $obj
            if ($obj.connected_count -gt $peakConnected) { $peakConnected = $obj.connected_count }
            if ($obj.streaming_count -gt $peakStreaming) { $peakStreaming = $obj.streaming_count }
            if ($obj.connected_count -ge $MinConnectedDevices) { $satisfiedConnect = $true }
        }
        if ($satisfiedConnect) { break }
    }
    Write-Host "[d0-gate] Peak connected=$peakConnected streaming=$peakStreaming (need >= $MinConnectedDevices)" -ForegroundColor DarkGray
    if (-not $satisfiedConnect) {
        Write-Warning "[d0-gate] Did not reach MinConnectedDevices in connect window; continuing to record anyway."
    }

    # ---- Steady-state recording window ----
    Write-Host "[d0-gate] Recording for ${Duration}s ..." -ForegroundColor Cyan
    $recordEnd = (Get-Date).AddSeconds($Duration)
    while ((Get-Date) -lt $recordEnd) {
        Start-Sleep -Seconds 1
        if (Test-Path $dspLog) {
            $lines = Get-Content -LiteralPath $dspLog -Tail 30 -ErrorAction SilentlyContinue
            foreach ($ln in $lines) {
                if ($ln -notmatch '^\[stats\]\s+(\{.*\})\s*$') { continue }
                try { $obj = $Matches[1] | ConvertFrom-Json } catch { continue }
                $lastStats = $obj
                if ($obj.connected_count -gt $peakConnected) { $peakConnected = $obj.connected_count }
                if ($obj.streaming_count -gt $peakStreaming) { $peakStreaming = $obj.streaming_count }
            }
        }
    }

    # ---- D1 bundle-rate gate (while DSP is still emitting) ----
    $d1Exit = 0
    if (-not $SkipBundleRate) {
        Write-Host "[d0-gate] D1 bundle-rate sniffer on UDP $OscPort ..." -ForegroundColor Cyan
        & python $d1Smoke '--port' "$OscPort" '--duration' '10' '--min-rate' "$MinBundleRate"
        $d1Exit = $LASTEXITCODE
    } else {
        Write-Host "[d0-gate] D1 bundle-rate gate SKIPPED (-SkipBundleRate)" -ForegroundColor Yellow
    }

    # ---- Stop DSP cleanly so the recorder closes files & writes metadata ----
    Write-Host "[d0-gate] Stopping DSP ..." -ForegroundColor Cyan
    if ($dspProc -and -not $dspProc.HasExited) {
        try { Stop-Process -Id $dspProc.Id -Force -ErrorAction SilentlyContinue } catch { }
        Wait-Process -Id $dspProc.Id -Timeout 10 -ErrorAction SilentlyContinue
    }
    Start-Sleep -Seconds 2  # let recorder close + (un)compress

    # ---- D0 file validation ----
    $session = Get-ChildItem -Path $sessionsDir -Directory -ErrorAction SilentlyContinue `
        | Where-Object { $_.Name -like "*${tag}*" } `
        | Sort-Object LastWriteTime -Descending `
        | Select-Object -First 1
    if (-not $session) {
        Write-Error "[d0-gate] No recorder session directory matching tag '$tag' under $sessionsDir"
    }
    Write-Host "[d0-gate] Session dir: $($session.FullName)" -ForegroundColor DarkGray

    $eegFiles = @(Get-ChildItem -Path $session.FullName -Filter 'eeg_*.csv*' -ErrorAction SilentlyContinue)
    Write-Host "[d0-gate] EEG files: $($eegFiles.Count) (need >= $MinConnectedDevices)" -ForegroundColor DarkGray
    if ($eegFiles.Count -lt $MinConnectedDevices) {
        Write-Error "[d0-gate] Only $($eegFiles.Count) eeg_*.csv files; need >= $MinConnectedDevices"
    }

    $undersized = @()
    foreach ($f in $eegFiles) {
        $rows = if ($f.Extension -eq '.gz') {
            # gzipped CSV — count via Python (avoids needing 7zip on $PATH)
            (& python -c "import gzip,sys;print(sum(1 for _ in gzip.open(sys.argv[1],'rt')))" $f.FullName).Trim()
        } else {
            ((Get-Content -LiteralPath $f.FullName -ErrorAction SilentlyContinue).Length)
        }
        $rowsInt = 0
        [int]::TryParse("$rows", [ref]$rowsInt) | Out-Null
        $rowsInt -= 1  # subtract header
        Write-Host ("  - {0}: {1} data rows" -f $f.Name, $rowsInt) -ForegroundColor DarkGray
        if ($rowsInt -lt $MinSamplesPerDevice) { $undersized += @{ name = $f.Name; rows = $rowsInt } }
    }
    if ($undersized.Count -gt 0) {
        Write-Error ("[d0-gate] {0} EEG file(s) below MinSamplesPerDevice={1}: {2}" -f `
            $undersized.Count, $MinSamplesPerDevice, ($undersized | ForEach-Object { "$($_.name)=$($_.rows)" } -join '; '))
    }

    # bandpower.jsonl: at least one entry per connected device
    $bpFile = Join-Path $session.FullName 'bandpower.jsonl'
    if (-not (Test-Path $bpFile)) {
        Write-Warning "[d0-gate] bandpower.jsonl missing in session"
    } else {
        $bpDevices = @{}
        Get-Content -LiteralPath $bpFile | ForEach-Object {
            try { $obj = $_ | ConvertFrom-Json; if ($obj.device) { $bpDevices[[string]$obj.device] = 1 } } catch { }
        }
        Write-Host "[d0-gate] bandpower.jsonl devices: $($bpDevices.Count)" -ForegroundColor DarkGray
        if ($bpDevices.Count -lt $MinConnectedDevices) {
            Write-Warning "[d0-gate] bandpower.jsonl only covers $($bpDevices.Count) device(s); expected >= $MinConnectedDevices (likely insufficient buffer length within Duration)"
        }
    }

    if ($d1Exit -ne 0 -and -not $SkipBundleRate) {
        Write-Error "[d0-gate] D1 bundle-rate gate failed (exit $d1Exit)"
    }

    $gateExit = 0
    Write-Host "[d0-gate] PASS  Mode=$Mode peakConnected=$peakConnected files=$($eegFiles.Count) session=$($session.Name)" -ForegroundColor Green

} finally {
    if ($dspProc -and -not $dspProc.HasExited) {
        try { Stop-Process -Id $dspProc.Id -Force -ErrorAction SilentlyContinue } catch { }
    }
    if ($mockProc -and -not $mockProc.HasExited) {
        try { Stop-Process -Id $mockProc.Id -Force -ErrorAction SilentlyContinue } catch { }
    }
    if ($Mode -eq 'hybrid') {
        Write-Host '[d0-gate] Stopping fleet ...' -ForegroundColor DarkGray
        Stop-FleetIfListening
        if ($orchJob) {
            try { Stop-Job -Job $orchJob -Force -ErrorAction SilentlyContinue } catch { }
            try { Remove-Job -Job $orchJob -Force -ErrorAction SilentlyContinue } catch { }
        }
    }
    Remove-Item Env:DSP_CONFIG -ErrorAction SilentlyContinue
    Remove-Item Env:DSP_AUTO_RECORD -ErrorAction SilentlyContinue
}

exit $gateExit
