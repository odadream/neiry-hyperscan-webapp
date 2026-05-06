# Единый runbook: лабораторный пайплайн Neiry Hyperscan

**Назначение:** одна точка входа для **запуска, пошаговой отладки, остановки** и **операторского чеклиста** стека «гарнитуры → ESP / CLI → LSL → DSP → Gateway → Dashboard / TouchDesigner». Сюда сведены содержания, которые ранее были разбросаны по `system-cold-start-shutdown.md`, `refactor-esp32-primary-pipeline.md` (операторская часть), разрозненным чеклистам и подсказкам в `AGENTS.md`.

**Каноничность:** редактируйте **этот файл** при изменении процедур. Глубокие темы (прошивка, протоколы, аудит) остаются в связанных документах — см. [§ 9 Индекс глубины](#9-индекс-связанных-документов-глубина).

---

## 1. Контур системы (напоминание)

| Слой | Типовой путь (лаборатория, ESP-primary) |
|------|------------------------------------------|
| Edge | Headband Pro → **ESP32-C5** (NimBLE) → USB → **esp32-bridge** (опц. TCP **serial-relay** на Windows) |
| Сырьё | **LSL**-outlet’ы (`Neiry-…`, суффикс модуля) |
| Вычисления | **DSP Engine** (`apps/dsp-engine`) — один процесс, несколько inlet → OSC на Gateway (**7000**) и при необходимости на TD (**7002**) |
| Агрегация | **Gateway** — WebSocket, кадр `td.frame.v1`, health, команды |
| UI | **Dashboard**; **TouchDesigner** — по OSC/WS из Gateway |

Альтернатива для отладки: **Windows CLI** (`apps/cli`) + BLE — только с флагом **`-WithCli`**; **не** держите те же гарнитуры одновременно на ESP и на CLI ([§ 2](#2-жёсткие-правила-выжимка)).

---

## 2. Жёсткие правила (выжимка)

Выполняйте полный текст: [`GOLDEN_RULES.md`](GOLDEN_RULES.md). Минимум перед каждым сеансом:

1. **Один держатель BLE на гарнитуру** — либо ESP-мост, либо CLI, либо SDK; не два одновременно на один MAC.
2. **LSL на Windows:** не запускать несколько процессов с `liblsl` из **одного** родителя Python — см. правила в `AGENTS.md` и GOLDEN_RULES.
3. **ESP-primary:** лаунчер по умолчанию — **Gateway + Dashboard + ESP fleet**; **`-WithCli`** — осознанно для паритета.
4. **COM / USB Serial/JTAG:** перед прошивкой или при странных зависаниях — `stop-services`, [`com-port-guard.ps1`](../../scripts/com-port-guard.ps1); мост не держать вместе с `idf.py monitor` на том же COM.
5. **Партиция MAC:** для fleet без «шторма» подключений в `var/temp/esp32-modules.json` нужны **`targetMacs`** по ребрам E1–E3 ([§ 5.3](#53-дашборд-после-старта)).

---

## 3. Лаунчер `scripts/start-services.ps1`

Полный справочник флагов:

```powershell
pwsh -NoProfile -File .\scripts\start-services.ps1 -Help
```

Сводная таблица (частое использование):

| Флаг | Назначение |
|------|------------|
| **`-KillStale`** | Аккуратно остановить предыдущий Neiry-стек (окна `Neiry *`, repo-scoped node), освободить типичные порты |
| **`-NoCycle`** | Без цикла логов (`NEIRY_RUN_ID`, `var/logs/cycle/…`) — «площадка», минимум артефактов |
| **`-NewCycle`** | Принудительно новый `runId` (игнор `current.json`) |
| **`-NoEsp`** | Только Gateway + Dashboard — без оркестратора мостов (дымовой тест UI/WS) |
| **`-ResolveEsp`** | Пересобрать `var/temp/esp32-modules.json` (COM → E*) |
| **`-ApplyHeadsetPartition`** | Слить партицию из `docs/devices/esp32-lab-headset-partition.json` в `targetMacs` |
| **`-WithDsp`** | Поднять DSP engine; **`-DspDelaySec N`** — задержка после мостов (часто 10–15 с) |
| **`-WithCli`** | Поднять Windows BLE CLI — **не** вместе с теми же гарнитурами на ESP |
| **`-TouchDesigner`** | OSC splitter: **7002** → Gateway **7000** + TD **7003** (проверьте патч TD) |
| **`-LegacyFrameMode`** | `GATEWAY_V2_FRAME_MODE=false` |
| **`-FrameRateHz`** | Целевая частота кадра Gateway (по умолчанию 30) |
| **`-MaxDevices`** | Для `-WithCli`: `--max-devices` |
| **`-CycleTag`** | Тег в `run.json` для отчётов |

Профиль флота: **`var/temp/esp32-modules.json`** (авто при отсутствии или через **`-ResolveEsp`**).

Остановка:

```powershell
pwsh -NoProfile -File .\scripts\stop-services.ps1
```

**`-Force`** — при зависаниях. См. также [`cycle-logging.md`](cycle-logging.md) про отчёт `cycle-report.ps1` при штатном stop.

---

## 4. Как запускать: режимы и стратегии

### 4.1 Production vs Debug (логи цикла)

| Цель | Команда | Логи цикла |
|------|---------|------------|
| **Production** — стек отлажен, мало артефактов | `start-services.ps1 -KillStale -NoCycle` (+ нужные флаги) | **Нет** `NEIRY_RUN_ID` |
| **Debug** — анализ за один прогон | `start-services.ps1 -KillStale` **без** `-NoCycle` | **Да** — [`cycle-logging.md`](cycle-logging.md) |

Повторное использование `runId`: если уже есть `var/logs/cycle/current.json`, лаунчер может вывести **`Cycle: reusing existing runId=…`**. Новый цикл: **`-NewCycle`** или `cycle-end.ps1` / штатный `stop-services`.

### 4.2 Пошаговый запуск (когда «целиком не взлетает»)

Поднимайте **слой за слоем**; следующий слой только если предыдущий стабилен несколько минут.

| Слой | Цель | Команда (корень репо) | Критерий «можно дальше» |
|------|------|------------------------|-------------------------|
| **0** | COM, BLE-реклама, профиль, **targetMacs** | `pwsh -NoProfile -File .\scripts\lab-cold-start-automation.ps1 -PreflightOnly -ResolveEsp` (метки/партиция по необходимости) | `esp32-modules.json` актуален, партиция записана |
| **1** | Gateway + Dashboard **без** ESP | `.\scripts\start-services.ps1 -KillStale -NoEsp -NoCycle` | Дашборд открывается, WebSocket **gateway live** |
| **2** | Полный edge **без** DSP/TD | `.\scripts\start-services.ps1 -KillStale -NoCycle -ApplyHeadsetPartition` (+ `-ResolveEsp` при смене USB) | `gateway.health.v1` → **espNodes**, стрим с ESP |
| **3** | + DSP | добавить **`-WithDsp -DspDelaySec 15`** (или больше) | Признаки на Gateway, нет гонки «DSP раньше LSL» |
| **4** | + TouchDesigner | добавить **`-TouchDesigner`** | OSC/патч TD согласован с портами из help лаунчера |
| **5** | Как на площадке | `lab-cold-start-automation.ps1 -KillStale` или полный `start-services` с нужными флагами | Полный сценарий A7→A8 |

Для **`lab-cold-start-automation.ps1`** см. параметры в скрипте (`-ExpectColors`, `-PartitionPath`, полный флот и т.д.). Узкий лаб (метки **4–7**): часто достаточно значений по умолчанию и [`esp32-lab-headset-partition.json`](../devices/esp32-lab-headset-partition.json).

**Важно:** при **`-NoEsp`** флаг **должен** быть явным для дымового стека; иначе поднимется оркестратор, и **Scan** может уйти в Windows CLI при `GATEWAY_SCAN_USES_CLI` и конфликтовать с ESP.

### 4.3 Одной командой (после отладки слоёв)

```powershell
pwsh -NoProfile -File .\scripts\lab-cold-start-automation.ps1 -KillStale
```

Или:

```powershell
.\scripts\start-services.ps1 -KillStale -NoCycle -ApplyHeadsetPartition
```

С DSP и типичной задержкой:

```powershell
.\scripts\start-services.ps1 -KillStale -NoCycle -ApplyHeadsetPartition -WithDsp -DspDelaySec 15
```

---

## 5. Холодный старт (пошагово)

### 5.1 Исходное состояние «всё выключено»

- ПК можно выключен; ESP не в USB **или** порядок как в привычном сценарии.
- Гарнитуры выключены до шага включения.

### 5.2 Production — последовательность A

| Шаг | Действие |
|-----|----------|
| **A1** | ПК загружен, сессия пользователя |
| **A2** | Подключить каждый ESP к USB (профиль `esp32-modules.json`) |
| **A3** | Включить гарнитуры (реклама BLE к моменту работы централей) |
| **A4** | При смене портов: `resolve-esp32-modules.ps1` или `start-services.ps1 -ResolveEsp` |
| **A5** | `start-services.ps1 -KillStale -NoCycle` (+ `-ApplyHeadsetPartition`, `-WithDsp` … по необходимости). **Без** `-WithCli`, если не нужен Windows BLE |
| **A6** | Открыть Dashboard (URL из окна Vite), проверить WebSocket |
| **A7** | **System Status** — чип **ESP fleet**, узлы **E1–E3** **ok** / **down**, тишина **silence** |
| **A8** | Убедиться в **targetMacs** → при необходимости **Start fleet** → **Connect All** → **Start All** |

Подробная семантика ESP-primary (приоритет источников, fleet-команды): [`refactor-esp32-primary-pipeline.md`](refactor-esp32-primary-pipeline.md).

### 5.3 Дашборд после старта

1. Профиль **`esp32-modules.json`** с **`targetMacs`** — иначе **Connect All** не маршрутизирует MAC на нужные мосты. Запись: `merge-esp32-target-partition.ps1` или preflight `lab-cold-start-automation`.
2. Если **ESP fleet: idle** или узлы **down** — **Start fleet** в панели ESP Fleet, затем снова проверить health.
3. **Connect All** — после готовности флота и партиции.
4. **Start All** — запуск стрима на мостах.
5. **Scan** в режиме ESP-primary **не** заменяет полноценный BLE-скан Windows; карточки приходят из событий ESP/Gateway.

### 5.4 Debug — таблица D0–D12 (полный порядок)

Используйте вместе с [§ 4.2](#42-пошаговый-запуск-когда-целиком-не-взлетает) при длительной отладке.

| № | Синхро с Production | Действие (Debug) |
|---|----------------------|------------------|
| **D0** | — | Прошивка/COM: [`esp-flash-and-debug-protocol.md`](esp-flash-and-debug-protocol.md); блокировка COM: `com-port-guard.ps1` |
| **D1** | A1 | ПК включён |
| **D2** | — | Смена меток ESP **E\***: `esp32-edge-lab-wizard.ps1 -Register`; реестр [`esp32-edge-registry.md`](esp32-edge-registry.md) |
| **D3** | — | Новая гарнитура: `headset-lab-wizard.ps1` или `scan-and-register-devices.py` |
| **D4** | — | Цикл: `note.ps1` / `cycle-begin.ps1` — см. [`cycle-logging.md`](cycle-logging.md) |
| **D5** | A2 | Все ESP в USB |
| **D6** | — | Заметка: `note.ps1 -Step A2 …` (какой COM к какому ребру) |
| **D7** | A3 | Гарнитуры включены |
| **D8** | A4 | COM→E*: `resolve-esp32-modules.ps1` или **`-ResolveEsp`**; опционально **`preflight-edge.ps1`** |
| **D9** | A5 | **`start-services.ps1 -KillStale`** + флаги, **без** `-NoCycle` если нужен цикл |
| **D10** | A6 | Dashboard, WS connected |
| **D11** | A7 | Как § 5.3 — ESP Fleet healthy |
| **D12** | A8 | Connect All / Start All; **Operator note** / **Mark step** → `ui.jsonl` |

---

## 6. Плавное выключение

### 6.1 Production (B1–B10)

| Шаг | Действие |
|-----|----------|
| **B1** | **Stop** / **Stop All** на стримах |
| **B2** | Остановить запись сессии (если велась) |
| **B3** | При **`-WithDsp`:** остановить DSP по политике одного родителя pylsl (см. runbook DSP) |
| **B4** | **Stop fleet** на Dashboard **или** `stop-services.ps1` |
| **B5** | При **`-WithCli`:** **Disconnect All** / **Release** |
| **B6** | Закрыть вкладки Dashboard |
| **B7** | Убедиться, что процессы Neiry завершились; при зависании **`stop-services.ps1 -Force`** |
| **B8** | Выключить гарнитуры при необходимости (долгое нажатие ~5 с) |
| **B9** | Отсоединить USB ESP после остановки мостов |
| **B10** | Shut down ПК из ОС при полном гашении |

### 6.2 Debug — добавки

| № | Содержание |
|---|------------|
| **DW1** | При странном состоянии: `note.ps1 -Step B4 …` перед остановкой |
| **DW2** | **`stop-services.ps1`** — по умолчанию маркер в `ui.jsonl`, **`cycle-report.ps1`**, удаление **`current.json`** |
| **DW3** | Отчёт не нужен: **`stop-services.ps1 -NoReport`** |
| **DW4** | Закрыть цикл без остановки оркестратора (редко): **`cycle-end.ps1`** |
| **DW5** | Остальное как B5–B10 |

Детали файлов цикла: [`cycle-logging.md`](cycle-logging.md).

---

## 7. Реестры и визарды (не каждый день)

Выполняются при смене парка плат/гарнитур, перепутанных наклеек **E1–E3**, новой гарнитуры в коде.

| Задача | Инструмент |
|--------|------------|
| Перепутаны метки ESP / снять MAC | `esp32-edge-lab-wizard.ps1 -Register` → [`esp32-edge-registry.md`](esp32-edge-registry.md), `docs/devices/esp32-edge-registry.json` |
| Новая плата **E4+** | Сначала запись в реестре JSON, затем wizard |
| Новая гарнитура / номер | `headset-lab-wizard.ps1` или `scan-and-register-devices.py` — см. [`ble-device-discovery.md`](../protocols/ble-device-discovery.md) |

После правок реестров: остановить мосты, не держать COM прошивкой и мостом одновременно.

---

## 8. Отладка: типичные симптомы

| Симптом | Куда смотреть |
|---------|----------------|
| Пустой Dashboard / нет устройств | **`targetMacs`**, **Start fleet**, `gateway.health.v1` **espNodes**, `esp32-modules.json` |
| Дубликаты / «лишние» устройства | Одновременно **ESP и `-WithCli`** на одни MAC — см. [`refactor-esp32-primary-pipeline.md`](refactor-esp32-primary-pipeline.md) |
| Нет признаков DSP | Сначала LSL и мосты, затем **`-WithDsp`**, увеличить **`-DspDelaySec`** |
| Нет байт с COM / мост пустой | **serial-relay**, не открывать COM монитором прошивки; см. [`esp32-multi-device-pipeline.md`](../research/esp32-multi-device-pipeline.md) |
| Нестабильный BLE / прошивка | [`esp-flash-and-debug-protocol.md`](esp-flash-and-debug-protocol.md), [`esp32-test-checklist.md`](esp32-test-checklist.md) (один мост) |
| Статический здоровье репозитория | [`audit-loop.md`](audit-loop.md) — `audit.ps1` |

---

## 9. Индекс связанных документов (глубина)

| Тема | Документ |
|------|----------|
| Семантика ESP-primary, rollback лаунчера | [`refactor-esp32-primary-pipeline.md`](refactor-esp32-primary-pipeline.md) |
| Сквозной лог цикла, `runId`, `note.ps1` | [`cycle-logging.md`](cycle-logging.md) |
| Прошивка ESP, bonding, не `erase-flash` без согласования | [`esp-flash-and-debug-protocol.md`](esp-flash-and-debug-protocol.md) |
| COM-лок, guard | [`com-port-lock-protocol.md`](com-port-lock-protocol.md) |
| Автo-бридж / relay | [`esp32-auto-bridge-runbook.md`](esp32-auto-bridge-runbook.md) |
| Edge preflight (COM, dist, python) | E2: [`e2-edge-observability.md`](e2-edge-observability.md), `preflight-edge.ps1` |
| Gate E0/E1 (железо) | [`e0-edge-gate.md`](e0-edge-gate.md), [`e1-multi-bridge.md`](e1-multi-bridge.md) |
| DSP Engine | [`d0-d1-dsp-engine.md`](d0-d1-dsp-engine.md) |
| Кадр Gateway, `td.frame.v1` | [`g-a-frame-pipeline.md`](g-a-frame-pipeline.md) |
| Dashboard v3, fleet UI | [`dashboard-v3.md`](dashboard-v3.md) |
| WebSocket API | [`gateway-websocket-api.md`](../protocols/gateway-websocket-api.md) |
| Измерения и open issues ESP32 | [`esp32-multi-device-pipeline.md`](../research/esp32-multi-device-pipeline.md) |
| Архитектура целевого зала | [`../architecture/planned-architecture-master.md`](../architecture/planned-architecture-master.md) |
| Жёсткие правила | [`GOLDEN_RULES.md`](GOLDEN_RULES.md) |
| Структура репо, команды | [`../../AGENTS.md`](../../AGENTS.md) |

---

## 10. Одна шпаргалка

| Фаза | Production | Debug |
|------|------------|--------|
| Старт | `start-services.ps1 -KillStale -NoCycle` (+ `-ApplyHeadsetPartition` для fleet) | [§ 4.2](#42-пошаговый-запуск-когда-целиком-не-взлетает) → полный лаунчер; или `lab-cold-start-automation.ps1 -KillStale` |
| Стоп | `stop-services.ps1` | то же → отчёт цикла при необходимости |
| Лог цикла | Нет (`-NoCycle`) | `var/logs/cycle/<runId>/` |
| Реестры | [§ 7](#7-реестры-и-визарды-не-каждый-день) | то же |

**Не делать:** выдёргивать ESP из USB при работающих мостах.

---

## Приложение A. Чеклист перед событием / площадкой (кратко)

Для выездных сценариев может дополняться [`event-preflight-checklist.md`](event-preflight-checklist.md) (T-24h / T-2h — общие пункты). Для **лабораторного стенда** приоритет у таблиц [§ 4–5](#4-как-запускать-режимы-и-стратегии).

---

*Объединяет и заменяет как единый план процедуры из: `system-cold-start-shutdown.md` (полное содержимое), операторские фрагменты `refactor-esp32-primary-pipeline.md`, пошаговая отладка по слоям, `AGENTS.md` (лаунчер). Дата консолидации: 2026-05-06.*
