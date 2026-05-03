#Requires -Version 7.2
<#
.SYNOPSIS
    G-C gate — verify Gateway emits gateway.health.v1 + JSONL run log AND that
    enabling HealthReporter does not regress td.frame.v1 throughput.

.DESCRIPTION
    Pipeline (mirrors g-a-frame-gate.ps1, plus health-specific assertions):

      mock-LSL N devices -> DSP Engine -> OSC :Port -> Gateway (frameMode=true,
                                                                health on)
                                                              |
                                                              v
                                          WS :8081  td.frame.v1 (regression)
                                                  + gateway.health.v1 (G-C)
                                                  + var/logs/gateway/run-*.jsonl

    Steps:
      1. Free WS port if stuck.
      2. Start lsl-mock-generator (-NDevices headbands).
      3. Start DSP engine (temp config -> osc.gateway_port = -OscPort).
      4. Build + start Gateway with:
           GATEWAY_V2_FRAME_MODE=true
           GATEWAY_SKIP_LSL=true
           GATEWAY_SKIP_SYSTEM_MONITOR=true
           GATEWAY_HEALTH_INTERVAL_MS=1000
           GATEWAY_HEALTH_LOG_DIR=<gate-scoped temp dir>
      5. Run smoke_gc_health.mjs (>= -MinHealthMsgs over -Duration s, with --log-dir).
      6. Run smoke_ga_frame.mjs (regression, >= -MinRate Hz).
      7. Tear down. Exit 0 only if BOTH smokes pass.

.PARAMETER NDevices
    Mock headbands count. Default 4.

.PARAMETER Duration
    Per-smoke measurement window. Default 8 s.

.PARAMETER MinHealthMsgs
    Minimum gateway.health.v1 messages within Duration. Default 5.

.PARAMETER MinRate
    Minimum td.frame.v1 rate (regression). Default 25 Hz.

.PARAMETER OscPort
    DSP -> Gateway OSC port. Default 7000.

.PARAMETER WsPort
    Gateway WS port. Default 8081.

.EXAMPLE
    pwsh -NoProfile -File .\scripts\g-c-health-gate.ps1
#>
param(
    [int]$NDevices = 4,
    [int]$Duration = 8,
    [int]$MinHealthMsgs = 5,
    [double]$MinRate = 25.0,
    [int]$OscPort = 7000,
    [int]$WsPort = 8081
)

$ErrorActionPreference = 'Stop'
$root = Resolve-Path (Join-Path $PSScriptRoot '..')

$dspMain    = Join-Path $root 'apps\dsp-engine\src\main.py'
$mockGen    = Join-Path $root 'apps\dsp-engine\tests\lsl-mock-generator.py'
$smokeGc    = Join-Path $root 'apps\gateway\tests\smoke_gc_health.mjs'
$smokeGa    = Join-Path $root 'apps\gateway\tests\smoke_ga_frame.mjs'
$gatewayDir = Join-Path $root 'apps\gateway'
$origConf   = Join-Path $root 'apps\dsp-engine\config.json'
$tempDir    = Join-Path $root 'var\temp'
$logsDir    = Join-Path $root 'var\logs'

foreach ($p in @($dspMain, $mockGen, $smokeGc, $smokeGa, $origConf)) {
    if (-not (Test-Path $p)) { Write-Error "Required file not found: $p" }
}
New-Item -ItemType Directory -Force -Path $tempDir, $logsDir | Out-Null

$ts = Get-Date -Format 'yyyyMMdd_HHmmss'
$tag = "g-c_$ts"
$tmpConf      = Join-Path $tempDir "dsp-engine-config-${tag}.json"
$dspLog       = Join-Path $logsDir "g-c-dsp-${tag}.log"
$mockLog      = Join-Path $logsDir "g-c-mock-${tag}.log"
$gwLog        = Join-Path $logsDir "g-c-gateway-${tag}.log"
$healthLogDir = Join-Path $tempDir "gateway-health-${tag}"
New-Item -ItemType Directory -Force -Path $healthLogDir | Out-Null

Write-Host "==[g-c-gate]== NDevices=$NDevices Duration=${Duration}s MinHealthMsgs=$MinHealthMsgs MinRate=$MinRate WS=$WsPort" -ForegroundColor Cyan

# ---- Free WS port if stuck ----
$portConn = Get-NetTCPConnection -LocalPort $WsPort -ErrorAction SilentlyContinue
if ($portConn) {
    foreach ($c in $portConn) {
        try { Stop-Process -Id $c.OwningProcess -Force -ErrorAction SilentlyContinue } catch { }
    }
    Start-Sleep 1
    Write-Host "[g-c-gate] Freed WS port $WsPort" -ForegroundColor DarkGray
}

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
$smokeGcExit = 1
$smokeGaExit = 1

try {
    Write-Host "[g-c-gate] Starting mock LSL (n=$NDevices) ..." -ForegroundColor Cyan
    $mockArgs = @($mockGen, '--config', $origConf, '--n-devices', "$NDevices",
                  '--name-template', 'Neiry-mock-{mac4}',
                  '--duration', "$($Duration * 2 + 60)")
    $mockProc = Start-Process -FilePath 'python' -ArgumentList (ConvertTo-QuotedArgs $mockArgs) `
        -RedirectStandardOutput $mockLog -RedirectStandardError "$mockLog.err" `
        -WindowStyle Hidden -PassThru
    Start-Sleep -Seconds 3

    Write-Host "[g-c-gate] Starting DSP (config=$tmpConf) ..." -ForegroundColor Cyan
    $env:DSP_CONFIG = $tmpConf
    $dspProc = Start-Process -FilePath 'python' -ArgumentList (ConvertTo-QuotedArgs @($dspMain)) `
        -WorkingDirectory (Join-Path $root 'apps\dsp-engine\src') `
        -RedirectStandardOutput $dspLog -RedirectStandardError "$dspLog.err" `
        -WindowStyle Hidden -PassThru
    Start-Sleep -Seconds 5

    Write-Host "[g-c-gate] Building + starting Gateway (frameMode=true, health=on) ..." -ForegroundColor Cyan
    $env:GATEWAY_V2_FRAME_MODE = 'true'
    $env:GATEWAY_OSC_PORT = "$OscPort"
    $env:GATEWAY_WS_PORT  = "$WsPort"
    $env:GATEWAY_SKIP_LSL = 'true'
    $env:GATEWAY_SKIP_SYSTEM_MONITOR = 'true'
    $env:GATEWAY_HEALTH_INTERVAL_MS = '1000'
    $env:GATEWAY_HEALTH_LOG_DIR = $healthLogDir
    $gwDist = Join-Path $gatewayDir 'dist\index.js'
    if (-not (Test-Path $gwDist)) {
        Write-Host "[g-c-gate] Building gateway (dist not found) ..." -ForegroundColor DarkGray
        Push-Location $gatewayDir
        try { & npm run build } finally { Pop-Location }
        if (-not (Test-Path $gwDist)) { Write-Error "Gateway build failed: $gwDist still missing" }
    }
    $gwProc = Start-Process -FilePath 'node' -ArgumentList (ConvertTo-QuotedArgs @($gwDist)) `
        -WorkingDirectory $gatewayDir `
        -RedirectStandardOutput $gwLog -RedirectStandardError "$gwLog.err" `
        -WindowStyle Hidden -PassThru
    Start-Sleep -Seconds 12

    Write-Host "[g-c-gate] Running smoke_gc_health (--duration $Duration --min-msgs $MinHealthMsgs --log-dir $healthLogDir) ..." -ForegroundColor Cyan
    & node $smokeGc `
        --url "ws://127.0.0.1:$WsPort" `
        --duration $Duration `
        --min-msgs $MinHealthMsgs `
        --log-dir $healthLogDir
    $smokeGcExit = $LASTEXITCODE

    Write-Host "[g-c-gate] Running smoke_ga_frame (regression, --min-rate $MinRate --duration $Duration) ..." -ForegroundColor Cyan
    & node $smokeGa `
        --url "ws://127.0.0.1:$WsPort" `
        --duration $Duration `
        --min-rate $MinRate `
        --min-devices $NDevices
    $smokeGaExit = $LASTEXITCODE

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
    Remove-Item Env:GATEWAY_HEALTH_INTERVAL_MS -ErrorAction SilentlyContinue
    Remove-Item Env:GATEWAY_HEALTH_LOG_DIR -ErrorAction SilentlyContinue
}

if ($smokeGcExit -ne 0 -or $smokeGaExit -ne 0) {
    Write-Host "[g-c-gate] FAIL (gc=$smokeGcExit ga=$smokeGaExit). Tail of Gateway log:" -ForegroundColor Red
    if (Test-Path $gwLog) { Get-Content -LiteralPath $gwLog -Tail 25 | ForEach-Object { Write-Host "  $_" } }
    if ($smokeGcExit -ne 0) { exit $smokeGcExit } else { exit $smokeGaExit }
}

Write-Host "[g-c-gate] PASS (gc + ga regression)" -ForegroundColor Green
exit 0
