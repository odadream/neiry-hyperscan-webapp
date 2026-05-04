#Requires -Version 7.2
<#
.SYNOPSIS
    Интерактивный мастер регистрации гарнитур (серийник → BLE → MAC в реестре).

.DESCRIPTION
    Запускает python scripts/scan-and-register-devices.py --wizard:
    ввод заводского серийного номера и операторской метки (1..7 и т.д.),
    затем циклы сканирования BLE до появления нужного серийника в рекламе.
    Обновляет packages/neiry-ble-core/src/devices.ts и apps/cli/.../hotswap/state.py,
    пересобирает neiry-ble-core.

.PARAMETER WizardTimeout
    Длительность одного BLE-прохода в секундах (по умолчанию 12).

.PARAMETER RepoRoot
    Корень репозитория (по умолчанию родитель этого каталога).

.EXAMPLE
    pwsh -NoProfile -File .\scripts\headset-lab-wizard.ps1
#>
param(
    [double]$WizardTimeout = 12,
    [string]$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
)

$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $RepoRoot

$py = Get-Command python -ErrorAction SilentlyContinue
if (-not $py) { $py = Get-Command py -ErrorAction SilentlyContinue }
if (-not $py) {
    throw 'Neither python nor py found on PATH (need bleak + BleakScanner).'
}

$script = Join-Path $RepoRoot 'scripts\scan-and-register-devices.py'
& $py.Source $script --wizard --wizard-timeout $WizardTimeout
exit $LASTEXITCODE
