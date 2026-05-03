#Requires -Version 7.2
<#
.SYNOPSIS
    G-A gate — end-to-end check of the frame pipeline (mock LSL -> DSP -> Gateway -> WS).

.DESCRIPTION
    Pipeline:

      mock-LSL N devices ──► DSP Engine ──► OSC :7000 ──► Gateway (frameMode=true)
                                                              │
                                                              ▼
                                            WS :8081  td.frame.v1 (>= -MinRate Hz)

    Steps:
      1. Free port 8081 (kill stale node).
      2. Start lsl-mock-generator with -NDevices headbands.
      3. Start DSP engine (apps/dsp-engine/src/main.py) with a temp config
         pointing osc.gateway_port at -OscPort (default 7000).
      4. Start Gateway with GATEWAY_V2_FRAME_MODE=true GATEWAY_OSC_PORT=$OscPort.
      5. Run apps/gateway/tests/smoke_ga_frame.mjs against ws://127.0.0.1:8081.
      6. Tear down everything; propagate smoke exit code.

    Logs land in var/logs/g-a-*.log. Temp DSP config lives in var/temp/.

.PARAMETER Mode
    'frame' (default, GATEWAY_V2_FRAME_MODE=true) or 'legacy' (false). Legacy
    mode runs the smoke with -AllowLegacy and only checks dsp.bandpower presence.

.PARAMETER NDevices
    How many mock headbands to spin up. Default 4.

.PARAMETER Duration
    Smoke measurement window in seconds. Default 10.

.PARAMETER MinRate
    Minimum td.frame.v1 rate. Default 25 Hz (target 30).

.PARAMETER OscPort
    DSP -> Gateway OSC port. Default 7000. Pass 17000 if real Gateway is
    already binding 7000 (the script writes a temp DSP config).

.PARAMETER WsPort
    Gateway WS port. Default 8081.

.EXAMPLE
    pwsh -NoProfile -File .\scripts\g-a-frame-gate.ps1

.EXAMPLE
    pwsh -NoProfile -File .\scripts\g-a-frame-gate.ps1 -Mode legacy -Duration 8
#>
param(
    [ValidateSet('frame', 'legacy')]
    [string]$Mode = 'frame',
    [int]$NDevices = 4,
    [int]$Duration = 10,
    [double]$MinRate = 25.0,
    [int]$OscPort = 7000,
    [int]$WsPort = 8081
)

$ErrorActionPreference = 'Stop'
$root = Resolve-Path (Join-Path $PSScriptRoot '..')

$dspMain   = Join-Path $root 'apps\dsp-engine\src\main.py'
$mockGen   = Join-Path $root 'apps\dsp-engine\tests\lsl-mock-generator.py'
$smoke     = Join-Path $root 'apps\gateway\tests\smoke_ga_frame.mjs'
$gatewayDir = Join-Path $root 'apps\gateway'
$origConf  = Join-Path $root 'apps\dsp-engine\config.json'
$tempDir   = Join-Path $root 'var\temp'
$logsDir   = Join-Path $root 'var\logs'

foreach ($p in @($dspMain, $mockGen, $smoke, $origConf)) {
    if (-not (Test-Path $p)) { Write-Error "Required file not found: $p" }
}
New-Item -ItemType Directory -Force -Path $tempDir, $logsDir | Out-Null

$ts = Get-Date -Format 'yyyyMMdd_HHmmss'
$tag = "g-a_${Mode}_$ts"
$tmpConf = Join-Path $tempDir "dsp-engine-config-${tag}.json"
$dspLog  = Join-Path $logsDir  "g-a-dsp-${tag}.log"
$mockLog = Join-Path $logsDir  "g-a-mock-${tag}.log"
$gwLog   = Join-Path $logsDir  "g-a-gateway-${tag}.log"

Write-Host "==[g-a-gate]== Mode=$Mode NDevices=$NDevices Duration=${Duration}s OscPort=$OscPort WS=$WsPort" -ForegroundColor Cyan

# ---- Free WS port if stuck ----
$portConn = Get-NetTCPConnection -LocalPort $WsPort -ErrorAction SilentlyContinue
if ($portConn) {
    foreach ($c in $portConn) {
        try { Stop-Process -Id $c.OwningProcess -Force -ErrorAction SilentlyContinue } catch { }
    }
    Start-Sleep 1
    Write-Host "[g-a-gate] Freed WS port $WsPort" -ForegroundColor DarkGray
}

# ---- Start-Process won't auto-quote args containing spaces (path has 'LAB Neiry'). ----
function ConvertTo-QuotedArgs {
    param([string[]]$Items)
    $out = @()
    foreach ($i in $Items) {
        if ($i -match '\s' -and $i -notmatch '^".*"$') { $out += '"' + $i + '"' } else { $out += $i }
    }
    return ($out -join ' ')
}

# ---- Build temp DSP config: gateway_port = $OscPort ----
$confObj = Get-Content -Raw -LiteralPath $origConf | ConvertFrom-Json
$confObj.osc.gateway_port = $OscPort
$confObj | ConvertTo-Json -Depth 10 | Set-Content -LiteralPath $tmpConf -Encoding utf8

$mockProc = $null
$dspProc  = $null
$gwProc   = $null
$smokeExit = 1
try {
    Write-Host "[g-a-gate] Starting mock LSL (n=$NDevices) ..." -ForegroundColor Cyan
    $mockArgs = @($mockGen, '--config', $origConf, '--n-devices', "$NDevices",
                  '--name-template', 'Neiry-mock-{mac4}',
                  '--duration', "$($Duration + 30)")
    $mockProc = Start-Process -FilePath 'python' -ArgumentList (ConvertTo-QuotedArgs $mockArgs) `
        -RedirectStandardOutput $mockLog -RedirectStandardError "$mockLog.err" `
        -WindowStyle Hidden -PassThru
    Start-Sleep -Seconds 3

    Write-Host "[g-a-gate] Starting DSP (config=$tmpConf) ..." -ForegroundColor Cyan
    $env:DSP_CONFIG = $tmpConf
    $dspProc = Start-Process -FilePath 'python' -ArgumentList (ConvertTo-QuotedArgs @($dspMain)) `
        -WorkingDirectory (Join-Path $root 'apps\dsp-engine\src') `
        -RedirectStandardOutput $dspLog -RedirectStandardError "$dspLog.err" `
        -WindowStyle Hidden -PassThru
    Start-Sleep -Seconds 5

    Write-Host "[g-a-gate] Starting Gateway (frameMode=$($Mode -eq 'frame')) ..." -ForegroundColor Cyan
    $env:GATEWAY_V2_FRAME_MODE = if ($Mode -eq 'frame') { 'true' } else { 'false' }
    $env:GATEWAY_OSC_PORT = "$OscPort"
    $env:GATEWAY_WS_PORT  = "$WsPort"
    # LSL Python children can flood the Node main thread and drag FrameClock
    # below 30 Hz; this gate only needs DSP→OSC→Gateway→WS.
    $env:GATEWAY_SKIP_LSL = 'true'
    $env:GATEWAY_SKIP_SYSTEM_MONITOR = 'true'
    $gwDist = Join-Path $gatewayDir 'dist\index.js'
    if (-not (Test-Path $gwDist)) {
        Write-Host "[g-a-gate] Building gateway (dist not found) ..." -ForegroundColor DarkGray
        Push-Location $gatewayDir
        try { & npm run build } finally { Pop-Location }
        if (-not (Test-Path $gwDist)) { Write-Error "Gateway build failed: $gwDist still missing" }
    }
    $gwProc = Start-Process -FilePath 'node' -ArgumentList (ConvertTo-QuotedArgs @($gwDist)) `
        -WorkingDirectory $gatewayDir `
        -RedirectStandardOutput $gwLog -RedirectStandardError "$gwLog.err" `
        -WindowStyle Hidden -PassThru
    # Give Gateway time to bind WS, then ~1 frame interval to start emitting
    # DSP needs ~4s bandpower window + settle; avoid measuring cold start.
    Start-Sleep -Seconds 12

    $smokeArgs = @($smoke,
                   '--url', "ws://127.0.0.1:$WsPort",
                   '--duration', "$Duration",
                   '--min-rate', "$MinRate",
                   '--min-devices', "$NDevices")
    if ($Mode -eq 'legacy') { $smokeArgs += '--allow-legacy' }
    Write-Host "[g-a-gate] Running smoke ..." -ForegroundColor Cyan
    & node @smokeArgs
    $smokeExit = $LASTEXITCODE

} finally {
    foreach ($p in @($gwProc, $dspProc, $mockProc)) {
        if ($p -and -not $p.HasExited) {
            try { Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue } catch { }
        }
    }
    Remove-Item Env:DSP_CONFIG -ErrorAction SilentlyContinue
    Remove-Item Env:GATEWAY_V2_FRAME_MODE -ErrorAction SilentlyContinue
    Remove-Item Env:GATEWAY_OSC_PORT -ErrorAction SilentlyContinue
    Remove-Item Env:GATEWAY_WS_PORT -ErrorAction SilentlyContinue
    Remove-Item Env:GATEWAY_SKIP_LSL -ErrorAction SilentlyContinue
    Remove-Item Env:GATEWAY_SKIP_SYSTEM_MONITOR -ErrorAction SilentlyContinue
}

if ($smokeExit -ne 0) {
    Write-Host "[g-a-gate] FAIL (exit $smokeExit). Tail of Gateway log:" -ForegroundColor Red
    if (Test-Path $gwLog) { Get-Content -LiteralPath $gwLog -Tail 25 | ForEach-Object { Write-Host "  $_" } }
    exit $smokeExit
}

Write-Host "[g-a-gate] PASS" -ForegroundColor Green
exit 0
