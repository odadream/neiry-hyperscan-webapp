# E2 — Наблюдаемость edge (multi-bridge)

**Назначение:** дорожка **E2** из [planned-architecture-master.md](../architecture/planned-architecture-master.md) §6.1 — единый preflight, агрегатор fleet-метрик и критерии прохождения для multi-ESP стенда.

E2 не вводит новые фоновые сервисы: только тонкие PowerShell-обёртки вокруг уже существующих endpoints (`/health` у моста и оркестратора) и LSL.

## Артефакты

| Файл | Назначение |
|------|-----------|
| `scripts/preflight-edge.ps1` | Один прогон перед стартом: COM enum, dist/index.js, python, URL ACL, com-port-guard по профилю. |
| `scripts/fleet-observe.ps1` | Continuous polling fleet `/health` → JSONL в `var/logs/fleet/fleet-<ts>.jsonl` + summary по Ctrl+C. |
| `scripts/e1-multi-bridge-gate.ps1` | Фактический pass/fail gate: fleet ok + LSL `--min-streams`. |
| `scripts/esp32-multi-bridge-orchestrator.ps1` | Запуск N мостов + fleet HTTP. |

## Runbook (старт → наблюдение → стоп)

### 1. Preflight

```powershell
pwsh -NoProfile -File .\scripts\preflight-edge.ps1 -ProfilePath .\var\temp\esp32-modules.json
```

Должен вывести `[preflight] OK`. Если FAIL — починить указанное (нет `dist`, не найден python, занят COM).

### 2. Запуск multi-bridge

```powershell
$root = (Get-Location).Path
$cmd = "& { Set-Location -LiteralPath '$root'; & '$root\scripts\esp32-multi-bridge-orchestrator.ps1' -ProfilePath '$root\var\temp\esp32-modules.json' }"
Start-Process pwsh -ArgumentList '-NoProfile','-ExecutionPolicy','Bypass','-Command',$cmd -WorkingDirectory $root
```

Окно оркестратора напечатает фактический fleet-порт (по умолчанию 18888, при конфликте 18889…). Если не 18888, выставить:

```powershell
$env:GATEWAY_FLEET_CONTROL_URL = 'http://127.0.0.1:18889'
```

### 3. Наблюдение

Окно 1 — fleet observer:

```powershell
pwsh -NoProfile -File .\scripts\fleet-observe.ps1 -DurationSec 120
```

Каждые 2 секунды печатает строку вида:

```
03:21:14 ok=True [m1 c=2 pps=510 sil=8] [m2 c=1 pps=250 sil=12] [m3 c=1 pps=240 sil=15]
```

По завершении — таблица per-module: `Samples / UptimePct / AvgPps / MaxPps / MaxSilenceMs`.

Окно 2 — LSL gate (опционально, чтобы зафиксировать прохождение):

```powershell
pwsh -NoProfile -File .\scripts\e1-multi-bridge-gate.ps1 -MinLslStreams <N> -Duration 30 -NamePattern "Neiry-m"
```

`<N>` — фактическое число гарнитур, разнесённых по модулям в текущем профиле.

### 4. Остановка

```powershell
# graceful (через fleet HTTP):
Invoke-WebRequest -Uri "http://127.0.0.1:18888/shutdown" -Method POST -TimeoutSec 5
# или (если ушёл на fallback):
Invoke-WebRequest -Uri "http://127.0.0.1:18889/shutdown" -Method POST -TimeoutSec 5
```

Если осталось живое реле/окна `cmd`:

```powershell
Get-CimInstance Win32_Process -Filter "name='cmd.exe'" | Where-Object { $_.CommandLine -match 'esp32-bridge\\dist' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
Get-Process python -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
```

## Критерии прохождения E2

Прогон считается успешным, если **за окно ≥ 60 с** при ожидаемом числе подключённых гарнитур выполнено:

| Метрика | Источник | Порог |
|---------|----------|-------|
| `fleet.ok` ratio | `fleet-observe` summary `ok ratio` | ≥ **95 %** |
| Per-module `UptimePct` | `fleet-observe` summary | ≥ **95 %** для каждого модуля с активными устройствами |
| `MaxSilenceMs` per module | `fleet-observe` summary | ≤ **3000 мс** для модулей со стримом |
| `AvgPps` per active device | `fleet-observe` summary `AvgPps` / число подключений | ≥ **150** (при цели 250 Hz × ~1.5 пакета/Hz binary) |
| LSL `--min-streams` | `e1-multi-bridge-gate.ps1` | exit 0 при ожидаемом N |

При несоблюдении — записать в `docs/research/esp32-multi-device-pipeline.md` под датой и продолжить с известными ограничениями (например, низкая частота на 3-device — отдельный open issue, не блокирующий E2).

## Формат JSONL `fleet-observe`

Одна строка на сэмпл:

```json
{
  "ts": "2026-05-03T00:21:14.7+03:00",
  "url": "http://127.0.0.1:18889",
  "ok": true,
  "modules": [
    {"id":"m1","port":18777,"healthy":true,"discovered":4,"connected":2,"packets":12871,"pps":510,"silenceMs":8},
    {"id":"m2","port":18778,"healthy":true,"discovered":2,"connected":1,"packets":3531,"pps":250,"silenceMs":12}
  ]
}
```

`pps` считается между двумя соседними сэмплами от одного модуля (`packets` дельта / интервал в секундах). При отсутствии предыдущего сэмпла — `-1`.

## Связанные документы

- [e0-edge-gate.md](e0-edge-gate.md) — single ESP × 3 (LSL only).
- [e1-multi-bridge.md](e1-multi-bridge.md) — multi-bridge runbook + fleet.
- [esp-flash-and-debug-protocol.md](esp-flash-and-debug-protocol.md) — общий протокол прошивки/отладки.
- [com-port-lock-protocol.md](com-port-lock-protocol.md) — освобождение COM.
- [planned-architecture-master.md §6.1](../architecture/planned-architecture-master.md) — позиция E2 в плане.
- [adr/ADR-001-host-mac-policy.md](../architecture/adr/ADR-001-host-mac-policy.md) — почему MAC allowlist живёт на хосте, а не в прошивке (важно для понимания, что новый MAC не требует flash).
