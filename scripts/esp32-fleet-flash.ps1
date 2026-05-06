#Requires -Version 7.2
<#
.SYNOPSIS
    Остановка сервисов, освобождение COM, idf build и прошивка всех ESP из fleet-профиля.

.DESCRIPTION
    1) Опционально: resolve-esp32-modules.ps1 (обновить COM из efuse MAC).
    2) Опционально: stop-services.ps1 — снять мост/оркестратор/Gateway, чтобы COM были свободны.
    3) com-port-guard -UseProfile — graceful shutdown bridge по control-портам и освобождение профильных COM.
    4) idf build в apps/esp32-firmware (то же дерево, что и одна плата).
    5) Для каждой строки профиля с serial=COM*: снова com-port-guard на этот COM, затем idf -p COMx flash.

    Требуется проинициализированное окружение из scripts/esp-idf-env.ps1 (скрипт делает dot-source сам).

    Перед запуском профиль должен существовать (обычно после resolve-esp32-modules.ps1):
      var/temp/esp32-modules.json

.PARAMETER Resolve
    Сначала выполнить resolve-esp32-modules.ps1 (определить COM по USB для каждого модуля из реестра).

.PARAMETER SkipStopServices
    Не вызывать stop-services.ps1 (если сервисы уже остановлены вручную).

.PARAMETER SkipComGuardPre
    Не вызывать начальный com-port-guard -UseProfile (не рекомендуется, если оркестратор мог держать порты).

.PARAMETER SkipBuild
    Пропустить idf build (использовать уже собранный build/).

.PARAMETER ProfilePath
    JSON профиль флота. По умолчанию: var/temp/esp32-modules.json

.PARAMETER FirmwareDir
    Каталог проекта ESP-IDF. По умолчанию: apps/esp32-firmware

.PARAMETER ModuleIds
    Подмножество модулей для прошивки, например @('E1','E3'). По умолчанию — все записи с COM* в профиле.

.EXAMPLE
    pwsh -NoProfile -File .\scripts\esp32-fleet-flash.ps1 -Resolve

.EXAMPLE
    pwsh -NoProfile -File .\scripts\esp32-fleet-flash.ps1 -SkipBuild

.EXAMPLE
    pwsh -NoProfile -File .\scripts\esp32-fleet-flash.ps1 -ModuleIds E1,E2
#>
param(
    [switch]$Resolve,
    [switch]$SkipStopServices,
    [switch]$SkipComGuardPre,
    [switch]$SkipBuild,
    [string]$ProfilePath = '',
    [string]$FirmwareDir = '',
    [string[]]$ModuleIds = @(),
    [switch]$Help
)

$ErrorActionPreference = 'Stop'

if ($Help) {
    Get-Help -Full $MyInvocation.MyCommand.Path
    exit 0
}

# Allow -ModuleIds E1,E2 as a single argument → split
if ($ModuleIds.Count -eq 1 -and [string]$ModuleIds[0] -match ',') {
    $ModuleIds = [string]$ModuleIds[0].Split(',', [System.StringSplitOptions]::RemoveEmptyEntries) |
        ForEach-Object { $_.Trim() } |
        Where-Object { $_ }
}

$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
if (-not $ProfilePath) {
    $ProfilePath = Join-Path $repoRoot 'var\temp\esp32-modules.json'
}
if (-not $FirmwareDir) {
    $FirmwareDir = Join-Path $repoRoot 'apps\esp32-firmware'
}

$ProfilePath = [System.IO.Path]::GetFullPath($ProfilePath)
$FirmwareDir = [System.IO.Path]::GetFullPath($FirmwareDir)

function Write-Step([string]$msg) {
    Write-Host ''
    Write-Host "[fleet-flash] $msg" -ForegroundColor Cyan
}

if ($Resolve) {
    Write-Step 'resolve-esp32-modules.ps1 (COM из реестра)'
    $resolveScript = Join-Path $PSScriptRoot 'resolve-esp32-modules.ps1'
    if (-not (Test-Path -LiteralPath $resolveScript)) { throw "Missing $resolveScript" }
    & pwsh -NoProfile -File $resolveScript
    if ($LASTEXITCODE -ne 0) { throw "resolve-esp32-modules.ps1 failed (exit $LASTEXITCODE)" }
}

if (-not (Test-Path -LiteralPath $ProfilePath)) {
    throw "Profile not found: $ProfilePath`nRun: pwsh -NoProfile -File .\scripts\resolve-esp32-modules.ps1"
}
if (-not (Test-Path -LiteralPath $FirmwareDir)) {
    throw "Firmware dir not found: $FirmwareDir"
}

$raw = Get-Content -LiteralPath $ProfilePath -Raw -Encoding utf8 | ConvertFrom-Json
$mods = @($raw)
if ($mods.Count -eq 0) {
    throw "Profile has no modules: $ProfilePath"
}

$idFilter = $null
if ($ModuleIds -and $ModuleIds.Count -gt 0) {
    $idFilter = [System.Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
    foreach ($x in $ModuleIds) {
        if ([string]$x) { [void]$idFilter.Add($x.Trim()) }
    }
}

$plan = [System.Collections.Generic.List[hashtable]]::new()
foreach ($m in $mods) {
    $id = [string]$m.id
    $serial = [string]$m.serial
    if ($idFilter -and -not $idFilter.Contains($id)) { continue }
    if ($serial -notmatch '^COM\d+$') { continue }
    $cp = 18777
    if ($null -ne $m.controlPort) {
        $cp = [int]$m.controlPort
    }
    [void]$plan.Add(@{
            id     = $id
            serial = $serial
            port   = $cp
        })
}

if ($plan.Count -eq 0) {
    throw "No modules with COM* serial to flash (check ProfilePath / ModuleIds). Profile: $ProfilePath"
}

Write-Step "Plan: $($plan.Count) module(s) → $(($plan | ForEach-Object { $_.serial }) -join ', ')"

if (-not $SkipStopServices) {
    Write-Step 'stop-services.ps1'
    $stopScript = Join-Path $PSScriptRoot 'stop-services.ps1'
    if (-not (Test-Path -LiteralPath $stopScript)) { throw "Missing $stopScript" }
    & pwsh -NoProfile -File $stopScript
    if ($LASTEXITCODE -ne 0) {
        Write-Warning "stop-services.ps1 exited $LASTEXITCODE (continuing — ports may still be busy)"
    }
}

$guardScript = Join-Path $PSScriptRoot 'com-port-guard.ps1'
if (-not (Test-Path -LiteralPath $guardScript)) { throw "Missing $guardScript" }

if (-not $SkipComGuardPre) {
    Write-Step 'com-port-guard -UseProfile (fleet)'
    & pwsh -NoProfile -File $guardScript -UseProfile -ProfilePath $ProfilePath
    if ($LASTEXITCODE -ne 0) {
        throw "com-port-guard -UseProfile failed (exit $LASTEXITCODE)"
    }
}

$idfEnv = Join-Path $PSScriptRoot 'esp-idf-env.ps1'
if (-not (Test-Path -LiteralPath $idfEnv)) { throw "Missing $idfEnv — see docs/ops/esp32-environment-source-of-truth.md" }
. $idfEnv

Push-Location $FirmwareDir
try {
    if (-not $SkipBuild) {
        Write-Step 'idf build'
        idf build
        if ($LASTEXITCODE -ne 0) { throw "idf build failed (exit $LASTEXITCODE)" }
    } else {
        Write-Step 'SkipBuild: using existing build/'
    }

    foreach ($row in $plan) {
        $com = $row.serial
        $mid = $row.id
        $ctl = $row.port
        Write-Step "Port guard + flash $mid ($com, control $ctl)"
        & pwsh -NoProfile -File $guardScript -Port $com -ControlPort $ctl
        if ($LASTEXITCODE -ne 0) {
            throw "com-port-guard failed on $com (exit $LASTEXITCODE)"
        }
        Write-Host "[fleet-flash] idf -p $com flash …" -ForegroundColor Yellow
        idf -p $com flash
        if ($LASTEXITCODE -ne 0) {
            throw "idf flash failed on $com ($mid) exit $LASTEXITCODE"
        }
        Write-Host "[fleet-flash] OK $mid @ $com" -ForegroundColor Green
    }
} finally {
    Pop-Location
}

Write-Host ''
Write-Host '[fleet-flash] All planned modules flashed.' -ForegroundColor Green
exit 0
