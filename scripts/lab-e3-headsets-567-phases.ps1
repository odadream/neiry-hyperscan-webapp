#Requires -Version 7.2
<#
.SYNOPSIS
    Атомарная проверка одного края E3 с гарнитурами 5→6→7: один COM, три фазы партиции.

.DESCRIPTION
    Из полного профиля флота вырезается только модуль E3, подставляются target MAC (5 / 5+6 / 5+6+7),
    merge → esp32-multi-bridge-orchestrator. В логе моста ищите diag.led.sys (LED v2.0) после прошивки
    с app_main diag.led.sys; до рефлеша ориентируйтесь на diag.state + паттерны LED из esp32-led-indication.md.

.PARAMETER TemplateProfile
    JSON флота (по умолчанию var/temp/esp32-modules.json). Должна быть ровно одна запись с id=E3 с COM/realy/control.

.PARAMETER Phase
    1, 2, 3 или All (последовательно 1→2→3).

.PARAMETER OrchDurationSec
    -Duration оркестратора на фазу (окно наблюдения).

.PARAMETER PauseBetweenPhases
    Если задан с All — пауза Enter между фазами (ручная проверка LED).

.PARAMETER FleetPort
    HTTP порт aggregated fleet.

.EXAMPLE
    pwsh -NoProfile -File .\scripts\lab-e3-headsets-567-phases.ps1 -Phase All -OrchDurationSec 300
#>
param(
    [string]$TemplateProfile = '',
    [ValidateSet('1', '2', '3', 'All')][string]$Phase = 'All',
    [int]$OrchDurationSec = 420,
    [int]$FleetPort = 18888,
    [switch]$PauseBetweenPhases,
    [switch]$Help
)

$ErrorActionPreference = 'Stop'
if ($Help) {
    Get-Help -Full $MyInvocation.MyCommand.Path
    exit 0
}

$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
if (-not $TemplateProfile) {
    $TemplateProfile = Join-Path $repoRoot 'var\temp\esp32-modules.json'
}
$TemplateProfile = [System.IO.Path]::GetFullPath($TemplateProfile)
$mergeScript = Join-Path $PSScriptRoot 'merge-esp32-target-partition.ps1'
$orchScript = Join-Path $PSScriptRoot 'esp32-multi-bridge-orchestrator.ps1'
$atomicProfile = Join-Path $repoRoot 'var\temp\esp32-modules-e3-only.json'
$scenarioDir = Join-Path $repoRoot 'docs\devices\esp32-e3-567-atomic'

foreach ($p in @($mergeScript, $orchScript, $scenarioDir)) {
    if (-not (Test-Path -LiteralPath $p)) { throw "Missing path: $p" }
}
if (-not (Test-Path -LiteralPath $TemplateProfile)) {
    throw "Template profile not found: $TemplateProfile"
}

$bridgeDist = Join-Path $repoRoot 'apps\esp32-bridge\dist\index.js'
if (-not (Test-Path -LiteralPath $bridgeDist)) {
    throw "Build esp32-bridge first: cd apps\esp32-bridge && npm run build"
}

$templateMods = @(Get-Content -LiteralPath $TemplateProfile -Raw -Encoding utf8 | ConvertFrom-Json)
$e3 = @($templateMods | Where-Object { $_.id -eq 'E3' })
if ($e3.Count -ne 1) {
    throw "Template must contain exactly one module with id=E3; got $($e3.Count)."
}

# JSON array with one element (not a lone object) for orchestrator.
@($e3[0]) | ConvertTo-Json -Depth 12 | Set-Content -LiteralPath $atomicProfile -Encoding utf8
Write-Host "[e3-567] Wrote single-edge profile: $atomicProfile" -ForegroundColor Cyan

$parts = [ordered]@{
    '1' = Join-Path $scenarioDir 'e3-p1-h5.partition.json'
    '2' = Join-Path $scenarioDir 'e3-p2-h56.partition.json'
    '3' = Join-Path $scenarioDir 'e3-p3-h567.partition.json'
}

$todo = @()
if ($Phase -eq 'All') { $todo = @('1', '2', '3') } else { $todo = @($Phase) }

$i = 0
foreach ($k in $todo) {
    $i += 1
    $pf = [string]$parts[$k]
    Write-Host "`n========== PHASE $k : $(Split-Path -Leaf $pf) ==========" -ForegroundColor Magenta
    Write-Host "Ожидание по LED после стрима см. docs/ops/esp32-led-indication.md (CONNECTED_n / STREAMING_n / rainbow)." -ForegroundColor DarkGray
    Write-Host "UART/мост: ищите type=diag.led.sys (payload.sysState) после обновления прошивки E3." -ForegroundColor DarkGray

    & pwsh -NoProfile -File $mergeScript -ProfilePath $atomicProfile -PartitionPath $pf
    if ($LASTEXITCODE -ne 0) { throw "merge failed exit $LASTEXITCODE" }

    $orchArgs = @(
        '-NoProfile'
        '-File'
        $orchScript
        '-ProfilePath'
        $atomicProfile
        '-FleetPort'
        "$FleetPort"
        '-Duration'
        "$OrchDurationSec"
    )
    Write-Host "[e3-567] Starting orchestrator (${OrchDurationSec}s)..." -ForegroundColor DarkCyan
    # Не Start-Process: пути с пробелом (LAB Neiry) иначе режутся после первого токена для -File.
    Push-Location -LiteralPath $repoRoot
    try {
        & (Get-Command pwsh).Source @orchArgs
    } finally {
        Pop-Location
    }
    foreach ($port in @($FleetPort, 18889, 18890, 18891, 18892)) {
        try {
            $null = & curl.exe -sS -m 4 -X POST -d '' "http://127.0.0.1:$port/shutdown" 2>$null
        } catch { }
    }
    Start-Sleep -Seconds 2

    $lastKey = [string]$todo[$todo.Count - 1]
    if ($PauseBetweenPhases -and ($k -ne $lastKey)) {
        Write-Host "Можете сверить LED и логи моста. Enter для следующей фазы..." -ForegroundColor Yellow
        $null = Read-Host
    }
}

Write-Host "`n[e3-567] Done. Health: http://127.0.0.1:$FleetPort/health (один модуль)." -ForegroundColor Green
exit 0
