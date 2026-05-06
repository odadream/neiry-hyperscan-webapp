# PowerShell — PSScriptAnalyzer

## Установка (один раз на машину)

```powershell
Install-Module PSScriptAnalyzer -Scope CurrentUser -Force -AllowClobber
```

Проверка: `Get-Command Invoke-ScriptAnalyzer`.

## Ручной прогон

Из корня репозитория:

```powershell
pwsh -NoProfile -File .\scripts\ps-lint.ps1
```

С warnings как ошибками (строго):

```powershell
pwsh -NoProfile -File .\scripts\ps-lint.ps1 -TreatWarningsAsErrors
```

## Настройки

- Корневой файл [PSScriptAnalyzerSettings.psd1](../../PSScriptAnalyzerSettings.psd1) — исключения правил и severity.
- IDE: [/.vscode/settings.json](../../.vscode/settings.json) указывает тот же файл для встроенной подсветки расширения **PowerShell**.

## Что сканируется

`scripts/`, `apps/dsp-engine/`, `apps/cli/src/tools/` — рекурсивно, **без** `node_modules`, `dist`, `build`, `fixtures`, **`scripts/legacy/`**.

## Интеграция с audit

Модуль **`powershellLint`** в `pwsh -NoProfile -File .\scripts\audit.ps1` (режимы static/live/hardware).

Только PowerShell:

```powershell
cd audit
npx tsx src/runner.ts --static --module powershellLint
```
