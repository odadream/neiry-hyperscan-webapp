#Requires -Version 7.2
<#
.SYNOPSIS
    Полный «с нуля» прогон стенда E1+E2: resolve → preflight → оркестратор → fleet gate (и опционально LSL).

.DESCRIPTION
    1. Сборка esp32-bridge (dist).
    2. resolve-esp32-modules.ps1 -Labels E1,E2 → var/temp/esp32-modules.json
    3. preflight-edge.ps1 -NoAutoResolve (профиль уже собран)
    4. Запуск esp32-multi-bridge-orchestrator.ps1 в фоне
    5. Ожидание готовности fleet /health
    6. e1-multi-bridge-gate.ps1 (-SkipLsl по умолчанию; с гарнитурами уберите)

.PARAMETER RequireLsl
    После fleet также запустить validate-esp32-lsl.py (нужны стримы; для 2×ESP
    обычно -MinLslStreams до 6). По умолчанию только fleet gate.

.PARAMETER MinLslStreams
    Передаётся в e1-multi-bridge-gate при -RequireLsl (по умолчанию 6).

.PARAMETER ReadyWaitSec
    Сколько секунд ждать ответ fleet /health после старта оркестратора.

.PARAMETER OrchestratorFleetPort
    Порт fleet HttpListener оркестратора. По умолчанию **18890**, чтобы не пересекаться с
    Gateway/SystemMonitor на 18888 (там часто уже есть ответ `/health` с чужим телом).

.EXAMPLE
    pwsh -NoProfile -File .\scripts\run-e1e2-edge-from-zero.ps1

.EXAMPLE
    pwsh -NoProfile -File .\scripts\run-e1e2-edge-from-zero.ps1 -RequireLsl -MinLslStreams 4
#>
param(
    [switch]$RequireLsl,
    [int]$MinLslStreams = 6,
    [int]$ReadyWaitSec = 90,
    [int]$OrchestratorFleetPort = 18890,
    [string]$FleetUrl = "http://127.0.0.1:$OrchestratorFleetPort"
)

$ErrorActionPreference = 'Stop'
$root = Resolve-Path (Join-Path $PSScriptRoot '..')

function Get-FleetBaseUrls {
    param([int]$PreferredPort)
    $ports = @($PreferredPort) + @(18888, 18889, 18890, 18891, 18892, 18893 | Where-Object { $_ -ne $PreferredPort } | Select-Object -Unique)
    return @($ports | ForEach-Object { "http://127.0.0.1:$_" })
}

function Stop-FleetIfListening {
    foreach ($u in (Get-FleetBaseUrls -PreferredPort $OrchestratorFleetPort)) {
        try {
            Invoke-WebRequest -Uri "$u/shutdown" -Method POST -TimeoutSec 3 -ErrorAction Stop | Out-Null
            Write-Host "[e1e2] Sent shutdown to $u" -ForegroundColor DarkGray
        } catch { }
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
                # Наш оркестратор: ok=true когда все мосты отвечают. Чужой listener на 18888 может отдавать ok=false.
                if ($h.ok -eq $true) {
                    return @{ ok = $true; url = $base; health = $h }
                }
            } catch { }
        }
        Start-Sleep -Milliseconds 600
    }
    return @{ ok = $false; url = $null; health = $null }
}

Write-Host '=== [1/5] esp32-bridge npm run build ===' -ForegroundColor Cyan
Push-Location (Join-Path $root 'apps\esp32-bridge')
try {
    npm run build
    if ($LASTEXITCODE -ne 0) { throw "npm run build failed: $LASTEXITCODE" }
} finally {
    Pop-Location
}

Write-Host '=== [2/5] resolve profile (E1, E2 only) ===' -ForegroundColor Cyan
$prof = Join-Path $root 'var\temp\esp32-modules.json'
$resolveScript = Join-Path $PSScriptRoot 'resolve-esp32-modules.ps1'
# Вызываем в текущем pwsh: при вложенном `pwsh -File ... -Labels E1 E2` второй токен уходит в -Ports.
& $resolveScript -Labels @('E1', 'E2') -ProfileOut $prof
if ($LASTEXITCODE -ne 0) { throw 'resolve-esp32-modules failed' }

Write-Host '=== [3/5] preflight-edge (-NoAutoResolve) ===' -ForegroundColor Cyan
& pwsh -NoProfile -File (Join-Path $PSScriptRoot 'preflight-edge.ps1') -ProfilePath $prof -NoAutoResolve
if ($LASTEXITCODE -ne 0) { throw 'preflight-edge failed' }

Stop-FleetIfListening

Write-Host '=== [4/5] start orchestrator (background job, -Duration safety) ===' -ForegroundColor Cyan
$orch = Join-Path $PSScriptRoot 'esp32-multi-bridge-orchestrator.ps1'
$fleetPortArg = "$OrchestratorFleetPort"
# Start-Job надёжнее Start-Process для длинного списка аргументов + путей с пробелами.
$orchJob = Start-Job -ScriptBlock {
    param($R, $P, $O, $Fp)
    Set-Location -LiteralPath $R
    & pwsh -NoProfile -ExecutionPolicy Bypass -File $O -ProfilePath $P -FleetPort $Fp -Duration 180
} -ArgumentList @($root, $prof, $orch, $fleetPortArg)
# Мост поднимает control HTTP только после TCP + bridge.ready (см. apps/esp32-bridge/src/index.ts).
Start-Sleep -Seconds 25

$gateExit = 1
try {
    $fleetWait = Wait-FleetHealthy -TimeoutSec $ReadyWaitSec -PreferredPort $OrchestratorFleetPort
    if (-not $fleetWait.ok) {
        throw "[e1e2] Fleet /health not ok within ${ReadyWaitSec}s. Проверьте COM, bridge dist, лог оркестратора."
    }
    $FleetUrl = $fleetWait.url
    $env:GATEWAY_FLEET_CONTROL_URL = $FleetUrl
    Write-Host "[e1e2] Fleet healthy: $FleetUrl" -ForegroundColor Green
    Write-Host ($fleetWait.health | ConvertTo-Json -Depth 6 -Compress)

    Write-Host '=== [5/5] E1 gate ===' -ForegroundColor Cyan
    $gateArgs = @(
        '-NoProfile', '-File', (Join-Path $root 'scripts\e1-multi-bridge-gate.ps1'),
        '-FleetUrl', $FleetUrl,
        '-MinLslStreams', "$MinLslStreams",
        '-Duration', '25',
        '-NamePattern', 'Neiry-E'
    )
    if (-not $RequireLsl) {
        $gateArgs += '-SkipLsl'
    }
    & pwsh @gateArgs
    $gateExit = $LASTEXITCODE
} finally {
    Write-Host '=== stopping fleet ===' -ForegroundColor Cyan
    Stop-FleetIfListening
    if ($orchJob) {
        try { Stop-Job -Job $orchJob -Force -ErrorAction SilentlyContinue } catch { }
        try { Remove-Job -Job $orchJob -Force -ErrorAction SilentlyContinue } catch { }
    }
}

if ($gateExit -ne 0) { exit $gateExit }
Write-Host '[e1e2] Done.' -ForegroundColor Green
exit 0
