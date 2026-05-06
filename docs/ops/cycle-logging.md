# Сквозной лог цикла cold-start / shutdown (`NEIRY_RUN_ID`)

Единый **`runId`** (`cycle-<UTC-ISO>`) связывает события дашборда, Gateway, мостов ESP32 и заметки оператора за один «сеанс» от запуска лаунчера до `stop-services.ps1`.

Полная схема файлов и отчёта: см. раздел **«Файловая раскладка»** ниже. Операторский runbook по шагам A/B: [`lab-pipeline-runbook.md`](lab-pipeline-runbook.md) (раньше — `system-cold-start-shutdown.md`).

## Когда создаётся цикл

| Триггер | Поведение |
|---------|-----------|
| `.\scripts\start-services.ps1` (по умолчанию) | Если **`var/logs/cycle/current.json`** ещё нет — новый `runId` и каталог. Если цикл уже открыт (**`cycle-begin.ps1`** или первая **`note.ps1`** без `current.json`) — **тот же `runId`/`cycleDir`** переиспользуются (`run.json` перезаписывается профилем лаунчера). Принудительно новый цикл: **`-NewCycle`**. |
| `.\scripts\start-services.ps1 -NoCycle` | Цикл **не** ведётся — только софт (площадка / production). |
| `.\scripts\cycle-begin.ps1` | Ручной старт цикла **без** запуска сервисов (например, до шага A2). |
| `.\scripts\note.ps1` без `-Run` при отсутствии `current.json` | Вызывает **`cycle-begin.ps1`** (авто-старт цикла); отключить: **`-NoAutoCycle`**. |
| `.\scripts\cycle-end.ps1` | Ручное закрытие цикла + отчёт (аналогично концу `stop-services.ps1`). |

## Файловая раскладка

```
var/logs/cycle/
  current.json              # активный цикл (для note.ps1 без -Run)
  <runId>/
    run.json                # манифест (флаги лаунчера, startedAt, tag)
    ui.jsonl                # Gateway CycleRecorder: ui.event.v1, cycle.*, command.ack
    operator.jsonl          # только CLI: scripts/note.ps1
    merged.jsonl            # генерируется cycle-report.ps1
    report.md               # человеко-читаемый отчёт
```

`var/logs/gateway/run-*.jsonl` и `var/logs/esp32-bridge/<module>/run_*/runtime.jsonl` получают строки с полем **`runId`** (или первую строку `_meta`), чтобы `cycle-report.ps1` мог их подтянуть.

## Схема одной записи (объединённый вид)

Поля в `merged.jsonl` после агрегации:

| Поле | Тип | Описание |
|------|-----|----------|
| `ts` | number | Время события, **epoch ms** (UTC). |
| `source` | string | `dashboard` \| `gateway` \| `operator` \| `orchestrator` \| `bridge` |
| `kind` | string | `cycle.start`, `cycle.end`, `step.enter`, `operator.note`, `command.dispatched`, `command.ack`, `command.timeout`, `gateway.health.v1`, … |
| `step` | string? | Шаг чеклиста: `A1`…`A8`, `B1`…`B10`, `misc`. |
| `data` | object? | Полезная нагрузка (текст заметки, `id` команды, `latencyMs` и т.д.). |

## Каналы ввода

### 1. Дашборд (`ui.event.v1` по WebSocket)

- **Шаг:** блок **Step** → **Mark step** (`kind: step.enter`).
- **Заметка:** панель **Operator note** (`kind: operator.note`, теги LED / headset / ESP).
- **Команды:** при каждом `dispatchCommand` пишется `command.dispatched` (с `sentAt`). Таймаут 15 s → `command.timeout`. Ответ сервера дублируется в `ui.jsonl` как `command.ack` со стороны **Gateway** (для склейки латентности в отчёте).

Фичефлаг: `FEATURES.operatorNotes` в [`apps/dashboard/src/lib/features.ts`](../../apps/dashboard/src/lib/features.ts).

### 2. CLI (`scripts/note.ps1`)

```powershell
pwsh -NoProfile -File .\scripts\note.ps1 -Step A5 -Text "ESP E2 blink red ~5s" -Tags led-blink-red,esp-e2 -Severity warn
```

`-Run` опционален: по умолчанию берётся `var/logs/cycle/current.json`.

### 3. Конец цикла

`.\scripts\stop-services.ps1` дописывает в `ui.jsonl` строку `cycle.end`, затем вызывает **`scripts/cycle-report.ps1`** (если не передан `-NoReport`).

## Отчёт

```powershell
pwsh -NoProfile -File .\scripts\cycle-report.ps1 -RunId cycle-2026-05-04T12-00-00Z
# или после stop-services — отчёт уже сгенерирован автоматически
```

В **`report.md`**: сводка, таблица латентности команд (`command.dispatched` + `command.ack` по `id`), заметки по шагам, простые эвристики (например, `command.timeout`).

## Связь с аудитом

`scripts/audit.ps1` по-прежнему проверяет статический код и (опционально) живой стек. Цикл логов **не заменяет** аудит, а даёт **трассу одного операторского прогона** для разбора после фразы «смотри лог цикла `<runId>`».

## Smoke

```bash
node apps/gateway/tests/smoke_cycle_recorder.mjs
```

Поднимает Gateway на порту **18081** с временным `runId`, шлёт `ui.event.v1`, проверяет `ui.jsonl`.
