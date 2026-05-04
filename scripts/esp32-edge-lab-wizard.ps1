#Requires -Version 7.2
<#
.SYNOPSIS
    Интерактивная базовая настройка лабораторных ESP (E1, E2, …): снятие MAC в реестр и/или прошивка.

.DESCRIPTION
    Режим -Register: по шагам просит подключить только одну плату с указанной меткой,
    читает `esptool read_mac`, записывает baseMac (и btMac, если есть в выводе) в
    docs/devices/esp32-edge-registry.json.

    Режим -Flash: для каждой метки — подключите эту плату, введите COM, com-port-guard,
    затем `idf -p COMx flash` (нужен предварительный `idf build` или -Build).

    Оба режима можно объединить: сначала -Register, затем -Flash.

.PARAMETER Register
    Пройти шаги снятия MAC и обновления реестра.

.PARAMETER Flash
    Пройти шаги прошивки (после -Build или уже собранного `apps/esp32-firmware/build`).

.PARAMETER Build
    Перед прошивкой выполнить `idf build` в apps/esp32-firmware.

.PARAMETER Labels
    Подмножество меток, например @('E1','E2'). По умолчанию — все `modules[].label` из реестра.

.PARAMETER RegistryPath
    Путь к esp32-edge-registry.json.

.PARAMETER FirmwareDir
    Каталог проекта ESP-IDF (по умолчанию apps/esp32-firmware).

.PARAMETER PythonExe
    Python с esptool (по умолчанию IDF v5.5 из scripts/esp-idf-env.ps1).

.PARAMETER SkipComGuard
    Не вызывать com-port-guard.ps1 перед flash.

.EXAMPLE
    pwsh -NoProfile -File .\scripts\esp32-edge-lab-wizard.ps1 -Register

.EXAMPLE
    pwsh -NoProfile -File .\scripts\esp32-edge-lab-wizard.ps1 -Flash -Build

.EXAMPLE
    pwsh -NoProfile -File .\scripts\esp32-edge-lab-wizard.ps1 -Register -Flash -Build
#>
param(
    [switch]$Register,
    [switch]$Flash,
    [switch]$Build,
    [string[]]$Labels,
    [string]$RegistryPath = (Join-Path $PSScriptRoot '..\docs\devices\esp32-edge-registry.json'),
    [string]$FirmwareDir = (Join-Path $PSScriptRoot '..\apps\esp32-firmware'),
    [string]$PythonExe,
    [switch]$SkipComGuard
)

$ErrorActionPreference = 'Stop'
$repoRoot = Resolve-Path (Join-Path $PSScriptRoot '..')

function Write-Step([string]$msg) {
    Write-Host ''
    Write-Host "[edge-wizard] $msg" -ForegroundColor Cyan
}

function Initialize-IdfEnv {
    $idfEnv = Join-Path $PSScriptRoot 'esp-idf-env.ps1'
    if (-not (Test-Path -LiteralPath $idfEnv)) { throw "Missing $idfEnv" }
    . $idfEnv
    $cmd = Get-Command python.exe -ErrorAction SilentlyContinue
    if (-not $cmd -or -not $cmd.Source) { throw 'python.exe not on PATH after esp-idf-env.ps1' }
    return [string]$cmd.Source
}

function Invoke-ReadMac([string]$ComPort, [string]$Py) {
    $out = & $Py -m esptool --port $ComPort read_mac 2>&1 | Out-String
    if ($LASTEXITCODE -ne 0) {
        return @{ ok = $false; error = "esptool exit $LASTEXITCODE"; raw = $out }
    }
    $baseM = [regex]::Match($out, '(?im)^\s*BASE\s+MAC:\s*([0-9a-f]{2}(?::[0-9a-f]{2}){5})\s*$')
    if (-not $baseM.Success) {
        return @{ ok = $false; error = 'BASE MAC not found in esptool output'; raw = $out }
    }
    $btM = [regex]::Match($out, '(?im)^\s*BT[_ ]?MAC:\s*([0-9a-f]{2}(?::[0-9a-f]{2}){5})\s*$')
    $bt = if ($btM.Success) { $btM.Groups[1].Value.ToLower() } else { $null }
    return @{
        ok      = $true
        baseMac = $baseM.Groups[1].Value.ToLower()
        btMac   = $bt
        raw     = $out
    }
}

function Read-RegistryJson([string]$Path) {
    if (-not (Test-Path -LiteralPath $Path)) { throw "Registry not found: $Path" }
    return (Get-Content -LiteralPath $Path -Raw -Encoding utf8 | ConvertFrom-Json)
}

function Write-RegistryJson([string]$Path, $JsonObj) {
    $dir = Split-Path -Parent $Path
    if (-not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Path $dir | Out-Null }
    $bak = "$Path.bak-$(Get-Date -Format 'yyyyMMdd-HHmmss')"
    Copy-Item -LiteralPath $Path -Destination $bak -Force
    $JsonObj | ConvertTo-Json -Depth 12 | Set-Content -LiteralPath $Path -Encoding utf8NoBOM
    Write-Host "[edge-wizard] Backup: $bak" -ForegroundColor DarkGray
}

if (-not $Register -and -not $Flash) {
    Write-Host @'
Использование:
  pwsh -NoProfile -File .\scripts\esp32-edge-lab-wizard.ps1 -Register          # только MAC → реестр
  pwsh -NoProfile -File .\scripts\esp32-edge-lab-wizard.ps1 -Flash -Build      # сборка + прошивка по шагам
  pwsh -NoProfile -File .\scripts\esp32-edge-lab-wizard.ps1 -Register -Flash -Build
'@
    exit 1
}

# Для -Flash нужен `idf` из esp-idf-env; для read_mac — python с esptool (обычно тот же IDF).
if ($Flash) {
    $null = Initialize-IdfEnv
    if (-not $PythonExe) {
        $PythonExe = (Get-Command python.exe -ErrorAction Stop).Source
    }
} elseif (-not $PythonExe) {
    $PythonExe = Initialize-IdfEnv
}
if (-not (Test-Path -LiteralPath $PythonExe)) {
    throw "Python not found: $PythonExe. Pass -PythonExe or fix esp-idf-env.ps1."
}

$reg = Read-RegistryJson -Path $RegistryPath
if (-not $reg.modules) { throw "Registry has no 'modules' array: $RegistryPath" }

$labelOrder = @()
if ($Labels -and $Labels.Count -gt 0) {
    $labelOrder = $Labels | ForEach-Object { $_.Trim() } | Where-Object { $_ }
} else {
    $labelOrder = @($reg.modules | ForEach-Object { $_.label } | Where-Object { $_ } | Sort-Object { [int]($_ -replace '\D','') }, { $_ })
}

# --- Register ---
if ($Register) {
    Write-Step 'Режим: запись MAC в реестр (по одной плате за раз).'
    foreach ($lab in $labelOrder) {
        $mod = @($reg.modules | Where-Object { $_.label -eq $lab })[0]
        if (-not $mod) {
            Write-Warning "Метка $lab не найдена в реестре — пропуск."
            continue
        }
        Write-Host ''
        Write-Host "╔══════════════════════════════════════════════════════════════╗" -ForegroundColor Yellow
        Write-Host "║  Подключите ТОЛЬКО плату с наклейкой  $lab  (остальные USB отключите).  " -ForegroundColor Yellow
        Write-Host "╚══════════════════════════════════════════════════════════════╝" -ForegroundColor Yellow
        $null = Read-Host "Когда только $lab в системе — нажмите Enter"

        $ports = @([System.IO.Ports.SerialPort]::GetPortNames() | Sort-Object -Unique)
        $com = $null
        if ($ports.Count -eq 0) {
            throw 'COM-порты не найдены. Подключите USB кабель.'
        }
        if ($ports.Count -eq 1) {
            $com = $ports[0]
            Write-Host "[edge-wizard] Обнаружен единственный порт: $com" -ForegroundColor Green
        } else {
            Write-Host 'Доступные порты:' ($ports -join ', ')
            $ans = Read-Host "Введите COM для $lab (например COM4)"
            $com = $ans.Trim()
            if ($com -notmatch '^COM\d+$') { throw "Некорректный порт: $com" }
        }

        $r = Invoke-ReadMac -ComPort $com -Py $PythonExe
        if (-not $r.ok) {
            Write-Host $r.raw -ForegroundColor DarkRed
            throw "read_mac failed: $($r.error)"
        }
        Write-Host "[edge-wizard] $lab @ $com → baseMac=$($r.baseMac) btMac=$($r.btMac)" -ForegroundColor Green

        $conflict = $null
        foreach ($other in $reg.modules) {
            if ($other.label -eq $lab) { continue }
            $ob = [string]$other.baseMac
            if ($ob -and $ob.ToLower() -eq $r.baseMac) {
                $conflict = $other
                break
            }
        }

        if ($conflict) {
            Write-Host ''
            Write-Host "[edge-wizard] CONFLICT: baseMac $($r.baseMac) уже записан за меткой $($conflict.label)." -ForegroundColor Yellow
            Write-Host "[edge-wizard] Это обычно означает, что наклейки перепутаны. Можно выполнить swap (обмен baseMac между $lab и $($conflict.label))." -ForegroundColor Yellow
            $ans = (Read-Host "Сделать swap меток $lab <-> $($conflict.label)? [y/N]").Trim().ToLower()
            if ($ans -ne 'y' -and $ans -ne 'yes') {
                throw "MAC $($r.baseMac) уже занят меткой $($conflict.label). Если это не swap — проверьте, что подключена только одна плата."
            }

            $labMod = @($reg.modules | Where-Object { $_.label -eq $lab })[0]
            if (-not $labMod) { throw "Internal: label $lab missing in registry." }

            $prevLabBase = [string]$labMod.baseMac
            $prevLabBt = $labMod.btMac

            $labMod.baseMac = $r.baseMac
            if ($r.btMac) { $labMod.btMac = $r.btMac }

            if ($prevLabBase) {
                $conflict.baseMac = $prevLabBase.ToLower()
                if ($prevLabBt) { $conflict.btMac = $prevLabBt }
            } else {
                $conflict.baseMac = $null
                $conflict.btMac = $null
            }

            $stamp = [DateTimeOffset]::UtcNow.ToString("yyyy-MM-dd HH:mm' UTC'")
            $labMod.notes = "MAC записан $stamp (swap $lab<->$($conflict.label), esp32-edge-lab-wizard.ps1 -Register); COM при настройке: $com."
            $conflict.notes = "MAC обновлён $stamp (swap $lab<->$($conflict.label), esp32-edge-lab-wizard.ps1 -Register)."

            Write-RegistryJson -Path $RegistryPath -JsonObj $reg
            Write-Host "[edge-wizard] Реестр обновлён (swap): $RegistryPath" -ForegroundColor Green
            $reg = Read-RegistryJson -Path $RegistryPath
            continue
        }

        foreach ($m in $reg.modules) {
            if ($m.label -eq $lab) {
                $m.baseMac = $r.baseMac
                if ($r.btMac) { $m.btMac = $r.btMac }
                $stamp = [DateTimeOffset]::UtcNow.ToString("yyyy-MM-dd HH:mm' UTC'")
                $m.notes = "MAC записан $stamp (esp32-edge-lab-wizard.ps1 -Register); COM при настройке: $com."
            }
        }
        Write-RegistryJson -Path $RegistryPath -JsonObj $reg
        Write-Host "[edge-wizard] Реестр обновлён: $RegistryPath" -ForegroundColor Green
        $reg = Read-RegistryJson -Path $RegistryPath
    }
}

# --- Flash ---
if ($Flash) {
    Write-Step 'Режим: прошивка (ESP-IDF). Убедитесь, что мост не держит COM.'
    Push-Location (Resolve-Path $FirmwareDir)
    try {
        if ($Build) {
            Write-Step 'idf build…'
            idf build
            if ($LASTEXITCODE -ne 0) { throw "idf build failed with exit $LASTEXITCODE" }
        }
        foreach ($lab in $labelOrder) {
            $mod = @($reg.modules | Where-Object { $_.label -eq $lab })[0]
            if (-not $mod) { continue }
            Write-Host ''
            Write-Host "╔══════════════════════════════════════════════════════════════╗" -ForegroundColor Magenta
            Write-Host "║  Прошивка: подключите плату  $lab  одну к ПК.                         " -ForegroundColor Magenta
            Write-Host "╚══════════════════════════════════════════════════════════════╝" -ForegroundColor Magenta
            $null = Read-Host "Готово — Enter"
            $ports = @([System.IO.Ports.SerialPort]::GetPortNames() | Sort-Object -Unique)
            if ($ports.Count -eq 0) { throw 'Нет COM-портов.' }
            $com = if ($ports.Count -eq 1) { $ports[0] } else {
                Write-Host 'Порты:' ($ports -join ', ')
                (Read-Host "COM для прошивки $lab (например COM4)").Trim()
            }
            if ($com -notmatch '^COM\d+$') { throw "Некорректный COM: $com" }

            if (-not $SkipComGuard) {
                $guard = Join-Path $PSScriptRoot 'com-port-guard.ps1'
                pwsh -NoProfile -File $guard -Port $com -ControlPort 18777
            }
            Write-Step "idf -p $com flash …"
            idf -p $com flash
            if ($LASTEXITCODE -ne 0) { throw "idf flash failed on $com exit $LASTEXITCODE" }
            Write-Host "[edge-wizard] $lab прошита на $com" -ForegroundColor Green
        }
    } finally {
        Pop-Location
    }
}

Write-Host ''
Write-Host '[edge-wizard] Готово.' -ForegroundColor Green
exit 0
