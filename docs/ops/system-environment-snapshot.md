# Снимок среды (локальная машина разработки)

Статичная запись на момент создания. При смене ПК или перед важными релизами обновите вручную или пересоберите блок «Как обновить».

**Дата снимка:** 2026-05-06

## Компьютер

| Параметр | Значение |
|----------|----------|
| Имя узла | `ASUSABR` |
| Производитель / модель | ASUSTeK **ASUS TUF Dash F15** FX516PR |
| Процессор | **11th Gen Intel Core i7-11370H** @ 3.30 GHz |
| ОЗУ | ~15,7 ГБ видимой памяти (~16 ГБ физической) |
| Архитектура | x64 |

## Операционная система

| Параметр | Значение |
|----------|----------|
| ОС | Windows 11 Pro |
| Версия NT | 10.0.26200 |
| Сборка | 26200 |
| DisplayVersion | 25H2 |

## Диски (локальные тома)

| Том | Метка | Размер | Свободно |
|-----|--------|--------|----------|
| **C:** | SYSTEM | ~487 ГБ | ~19 ГБ |
| **D:** | DATA | ~465 ГБ | ~45 ГБ |

## Инструменты разработки

| Инструмент | Версия |
|------------|--------|
| Node.js | v22.17.0 |
| npm | 11.8.0 |
| Git | 2.46.0.windows.1 |
| PowerShell | 7.6.0 |

## Репозиторий (корень workspace)

| Параметр | Значение |
|----------|----------|
| Имя пакета | `neiry-hyperscan` |
| Версия (root `package.json`) | 0.7.0 |
| Ветка Git | `refactor/esp32-primary-pipeline` |
| Последний коммит на снимке | `64d9308` — chore(audit): PSScriptAnalyzer lint module; ignore wizard backups; vscode settings; AGENTS |
| Относительно `origin` | ahead 6 |

## Как обновить снимок

В корне репозитория:

```powershell
# Версии
node -v; npm -v; git --version
$PSVersionTable.PSVersion

# ОС и железо
Get-ComputerInfo -Property CsName,WindowsVersion,OsHardwareAbstractionLayer,OsArchitecture,CsProcessors,CsTotalPhysicalMemory,CsManufacturer,CsModel
Get-CimInstance Win32_OperatingSystem | Select-Object Caption, Version, BuildNumber, OSArchitecture, @{N='RAM_GB';E={[math]::Round($_.TotalVisibleMemorySize/1MB,2)}}

# Диски
Get-Volume | Where-Object { $_.DriveLetter } | Select-Object DriveLetter, FileSystemLabel, @{N='SizeGB';E={[math]::Round($_.Size/1GB,2)}}, @{N='FreeGB';E={[math]::Round($_.SizeRemaining/1GB,2)}}

# Git
git rev-parse --abbrev-ref HEAD
git log -1 --oneline
git status -sb
```

Отредактируйте таблицы в этом файле по выводу команд.
