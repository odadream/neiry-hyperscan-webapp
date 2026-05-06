# Планируемая архитектура — единая точка входа (master)

**Назначение:** один файл, к которому можно обратиться **в любой момент** и с **любым контекстом**: что строим, что уже есть, какие две линии развития согласованы, в каком порядке внедрять.  
**Аудитория:** разработчики, операторы зала, агенты IDE.  
**Статус:** живой консолидированный план; детали алгоритмов и протоколов — в связанных документах ниже.

---

## 1. Как пользоваться этим документом

| Если вы… | Действие |
|-----------|----------|
| **Новый агент / нет контекста** | Прочитайте §2–§4, затем §7 (дорожная карта). Остальное — по ссылкам. |
| **Меняете Gateway** | §4.2, §5 (роли ingress), [gateway-v2-tech-design.md](gateway-v2-tech-design.md). |
| **Меняете ESP / bridge / оркестратор** | §4.1, [esp32-roadmap-12-devices.md](esp32-roadmap-12-devices.md), [esp32-multi-device-pipeline.md](../research/esp32-multi-device-pipeline.md). |
| **Готовите спектакль (live)** | [spectacle-target-architecture.md](spectacle-target-architecture.md) + §5 + §7. |
| **Нужны жёсткие правила Windows / LSL** | [../ops/GOLDEN_RULES.md](../ops/GOLDEN_RULES.md), `AGENTS.md`. |

Обязательно к прочтению для любых изменений в пайплайне: [`../ops/GOLDEN_RULES.md`](../ops/GOLDEN_RULES.md).

---

## 2. Контекст за 60 секунд

- **Устройство:** Neiry Headband Pro, EEG по BLE.  
- **Два пути ingestion (репозиторий):**  
  1. **CLI** (`apps/cli`) + Windows BLE — лаб, parity, **не** целевой критический контур для зала.  
  2. **ESP32 fleet** (`apps/esp32-firmware`) → USB serial → **`esp32-bridge`** → **LSL** — **целевой контур для спектакля и масштаба до 12 гарнитур** (несколько ESP × до 3 BLE ACL).  
- **Верхний слой:** `apps/gateway` (WebSocket, агрегация, команды), `apps/dashboard`, TouchDesigner и прочие клиенты.  
- **DSP:** bandpower, sync-метрики и т.д. — сегодня в основном отдельные Python-процессы / скрипты; **целевое состояние зала** — **один процесс DSP Engine** с множеством LSL inlet (см. §5).

---

## 3. Две картины: «как сейчас» и «целевой зал»

| Аспект | Как сейчас (репо + практика 2026-Q2) | Целевой зал (спектакль + согласованный план) |
|--------|--------------------------------------|---------------------------------------------|
| BLE → сырьё | ESP path реализован; лимиты 3 ACL/ESP изучаются | Только ESP path в критическом контуре |
| LSL outlets | N процессов `esp32-bridge`, префиксы `ESP32_MODULE_ID` | То же + предсказуемые имена для 12 потоков |
| Кто читает сырой LSL | **Gateway** поднимает дочерние Python `lsl-bridge.py` на потоки ([`apps/gateway/src/lsl-inlet.ts`](../../apps/gateway/src/lsl-inlet.ts)) + отдельные DSP-скрипты в лабе | **Один DSP Engine** (один процесс Python / один родитель `pylsl` для всех 12 inlet); **Gateway не конкурирует за сырой LSL** в зале |
| Признаки → Gateway | OSC / разрозненные пути; шторм событий — известная проблема | Батч 30 Hz (или эквивалент): см. Gateway v2 Phase 0 |
| TD | Несколько контрактов (legacy WS, OSC) | **Один выбранный канон на шоу**: `td.frame.v1` **или** согласованный OSC+WS; не оба без явного правила |
| Команды на устройства | Dashboard → Gateway → IPC CLI **или** сценарии bridge | Dashboard → Gateway → **маршрут на нужный bridge** (fleet / оркестратор HTTP) → serial JSON на ESP |
| Лаунчер `start-services.ps1` (Windows) | Часто CLI + ESP параллельно → риск дублирования `device.state` в Gateway | **По умолчанию:** Gateway + Dashboard + **ESP fleet**; Windows CLI BLE — **`-WithCli`** (отладка). Ingress помечается `source` (`esp32` / `cli`), приоритет **ESP**. См. [refactor-esp32-primary-pipeline.md](../ops/refactor-esp32-primary-pipeline.md). |

**Важно:** строка «Gateway читает LSL» — это **текущая реализация и фаза G1 roadmap**, а не финальное состояние зала. Оба утверждения в документации **корректны в своей фазе**; переход описан в §7.

---

## 4. Целевая логическая архитектура (единая схема)

Ниже — **целевое** состояние после rollout (см. §7). Промежуточные этапы могут временно совмещать legacy ingress.

```mermaid
flowchart TB
  subgraph edge [Периферия]
    HB[Headband до 12]
    ESP[ESP32-C5 fleet 4x3]
    HB --> ESP
  end

  subgraph ingest [Ingestion host]
    ORCH[Orchestrator PowerShell + profile JSON]
    REL[serial-relay TCP optional]
    BR[esp32-bridge x N]
    ESP --> REL
    REL --> BR
    ORCH --> BR
    ORCH --> REL
  end

  subgraph raw [Сырой сигнал]
    LSL[LSL outlets Neiry-mX-*]
    BR --> LSL
  end

  subgraph compute [Вычисления зала]
    DSP[DSP Engine single Python pylsl 12 inlets]
    LSL --> DSP
  end

  subgraph app [Приложения]
    GW[Gateway Node state QoS commands]
    DASH[Dashboard]
    TD[TouchDesigner]
    DSP -->|batched features OSC or internal| GW
    DSP -->|optional direct OSC policy| TD
    GW --> DASH
    GW --> TD
    DASH -->|WS commands| GW
    GW -->|route to module| ORCH
  end

  subgraph obs [Наблюдаемость]
    VAR[var/logs var/data]
    GW --> VAR
    BR --> VAR
    DSP --> VAR
  end
```

### 4.1 Плоскость данных (кратко)

1. ESP → (опционально relay) → bridge → **LSL сырья**.  
2. **DSP Engine** забирает все нужные LSL-потоки, считает качество / bandpower / neurosync, пишет сессии при необходимости.  
3. В Gateway попадают **уже агрегированные** данные (не per-sample шторм), плюс статусы от bridge/fleet.  
4. TD и Dashboard получают данные по **выбранному** контракту (§3).

### 4.2 Плоскость управления

- Оператор / сцена: **Dashboard** → WebSocket → **Gateway** → **HTTP fleet / оркестратор** → нужный **bridge** → serial JSON → **ESP**.  
- Здоровье fleet: агрегированный endpoint (например `http://127.0.0.1:18888/health`) — см. [esp32-roadmap-12-devices.md](esp32-roadmap-12-devices.md).

### 4.3 Идентичность и конфиг

- Сквозной `deviceId` / label; LSL имена с модулем (`ESP32_MODULE_ID`).  
- Группы пар для sync (например `var/config/sync-groups.json`) — читает DSP, чтобы не считать полный граф на сцене; см. [spectacle-target-architecture.md](spectacle-target-architecture.md) §0.

---

## 5. Зафиксированные архитектурные решения (разруливание противоречий)

1. **LSL и Windows:** не запускать несколько потребителей `liblsl` из **одного родителя Python** через `subprocess` так, как это ломает multicast; для Node — отдельные дочерние процессы Python допустимы, но **в зале** целимся в **один** DSP-процесс на весь сырой EEG — см. `AGENTS.md`.  
2. **Gateway v2 чертёж** показывает `LSLIngress` — это отражает **текущий и переходный** дизайн агрегации в Node. **Финальный зал:** сырой LSL **не** является обязательным входом Gateway; ingress признаков — батч от DSP (и статусы от bridge). Документ v2 остаётся источником по **кадру, QoS, `td.frame.v1`**; источник сырья эволюционирует.  
3. **Два канала в TD (DSP→TD и Gateway→TD):** по умолчанию на шоу выбирается **один** канонический путь; второй только как явно включённый fallback для репетиции.  
4. **CLI path** остаётся для лаба и диагностики, не объявляется устаревшим кодом в этом master-документе; **SLO спектакля** к нему не привязывается.

---

## 6. План реализации (rollup)

Фазы сгруппированы по **дорожкам**. Порядок внутри дорожки — логический; часть работ можно параллелить, если не нарушены зависимости внизу таблицы.

### 6.1 Дорожка E — Edge (ESP + bridge + fleet)

| ID | Содержание | Критерий выхода | Детали |
|----|------------|-----------------|--------|
| **E0** _(gate in repo 2026-05-03)_ | Стабилизация **1 ESP × 3**: прошивка/bridge по критериям [esp32-single-esp-prerequisites.md](esp32-single-esp-prerequisites.md) §5; **автоматический LSL-gate** — `scripts/e0-edge-gate.ps1` + [e0-edge-gate.md](../ops/e0-edge-gate.md); `validate-esp32-lsl.py --min-streams` / `--max-gaps`. Фактический «exit ready» по железу фиксируется прогоном gate и строкой в research. | §5 в prerequisites; G0 в [esp32-roadmap-12-devices.md](esp32-roadmap-12-devices.md) |
| **E1** _(done 2026-05-03)_ | Multi-bridge: N COM, `ESP32_MODULE_ID`, оркестратор, fleet **`/health` на порту 18888** (как Gateway; параметр `-FleetPort`, авто-fallback `18889..18892` при URL ACL коллизии). Исправлены: JSON-профиль как массив из одного объекта; `com-port-guard` с **реальным** `controlPort` модуля; запуск Python-реле через `ProcessStartInfo.ArgumentList` (фикc пробела в пути); запуск моста из `dist/index.js` (а не tsx). Пример профиля: [examples/esp32-modules-2x.example.json](../ops/examples/esp32-modules-2x.example.json). Gate: `scripts/e1-multi-bridge-gate.ps1`. Runbook: [e1-multi-bridge.md](../ops/e1-multi-bridge.md). Gateway: `GATEWAY_FLEET_CONTROL_URL`. | G1 в [esp32-roadmap-12-devices.md](esp32-roadmap-12-devices.md) |
| **E2** _(done 2026-05-03)_ | Наблюдаемость edge: `scripts/preflight-edge.ps1` (COM/dist/python/URL ACL/com-port-guard) и `scripts/fleet-observe.ps1` (JSONL в `var/logs/fleet/` + summary). Critтерии E2-gate в runbook. | Runbook: [e2-edge-observability.md](../ops/e2-edge-observability.md), G2 в [esp32-roadmap-12-devices.md](esp32-roadmap-12-devices.md) |
| **E3** | Политики деградации при обрыве одной гарнитуры / модуля | Сценарий «один выпал» не валит весь кадр | G3 + spectacle SLO |

### 6.2 Дорожка G — Gateway (транспорт, кадр, QoS)

Источник фаз: [gateway-v2-tech-design.md](gateway-v2-tech-design.md) §Implementation plan.

| ID | Содержание | Критерий выхода |
|----|------------|-----------------|
| **G0** _(done 2026-05-03)_ | Ingress normalization: OSC bundles 30 Hz от DSP, coalescing в Unifier (33 ms), `osc-listener.parseAll`. Порты согласованы: DSP → Gateway `7000`, DSP → TD `7002`. | Нет шторма per-sample на WS; bundles доходят до Gateway без `Parse error` |
| **G-A** _(done 2026-05-03)_ | `FrameClock` + `FrameAssembler`, флаг `GATEWAY_V2_FRAME_MODE`; чистый cut: при `true` на WS нет `dsp.bandpower`/`sync.matrix`; `statusDelta` — реальная дельта; `esp32-bridge → Gateway` exponential backoff + `/health.gateway`. Gate: [`scripts/g-a-frame-gate.ps1`](../../scripts/g-a-frame-gate.ps1). Runbook: [`g-a-frame-pipeline.md`](../ops/g-a-frame-pipeline.md). | `td.frame.v1` доступен клиентам; smoke ≥25 Hz в gate-конфигурации |
| **G-A.5** _(done 2026-05-03)_ | Per-client outbound queue в `GatewayWebSocketServer`: `td.frame.v1` — latest-only (один pending-слот); остальные типы — FIFO max 512 с отбрасыванием старых; soft cap `bufferedAmount` **4 MiB**/сокет (раньше до 100 MiB); drain через `setImmediate` при backpressure. | Заметное снижение лагов при burst; медленный клиент не блокирует event loop на `send()` |
| **G-B** _(done 2026-05-03)_ | WS: `classifyWsOutboundPriority` + три очереди (P0/P1/P2), счётчики дропов, P2 cap при давлении; DSP→Gateway **compact** `/neiry/compact/v1` (`osc.compact_gateway` или `GATEWAY_OSC_COMPACT_MODE`). | Деградация предсказуема; опционально меньше UDP на loopback |
| **G-C** _(done 2026-05-03)_ | `gateway.health.v1` 1 Hz WS broadcast (P0) + JSONL append `var/logs/gateway/run-<iso>.jsonl`; envs `GATEWAY_HEALTH_INTERVAL_MS` / `GATEWAY_HEALTH_LOG_DIR` / `GATEWAY_SKIP_HEALTH`; Dashboard `Sidebar` блок Gateway Health (FPS / jitter / WS drops / ESP32 fleet). Gate: [`scripts/g-c-health-gate.ps1`](../../scripts/g-c-health-gate.ps1) (включает регрессию `smoke_ga_frame`). Runbook: [`g-c-observability.md`](../ops/g-c-observability.md). | Dashboard / оператор видят health 1 Hz; smoke в gate ≥5 сообщений + ≥5 строк JSONL; регрессия `td.frame.v1` ≥25 Hz |
| **G-C.5** _(done 2026-05-03)_ | Авто-деградация: `GatewayDegradationController` на 1 Hz health-тике; вход **3** подряд «плохих» интервалов (`actualFps < 0.8×nominal` **или** `p2Delta>100`), выход **5** подряд «хороших» при активной деградации (`actualFps ≥ 0.85×текущий clock` **и** `p2Delta≤20`). Действия: `FrameClock`+assembler **nominal→floor(nominal/2)** Hz; `FrameAssembler` **sync bands 4→1** (`theta` only); `GatewayWebSocketServer` **P2 cap=48** (`setGc55TransportDegraded`). Env `GATEWAY_AUTO_DEGRADE` (default = `GATEWAY_V2_FRAME_MODE`). Поле `gateway.health.v1.degradation.{active,nominalFpsTarget,effectiveFrameRateHz}`. | Под sustained сигналом Gateway сам снижает нагрузку; восстановление без рестарта |
| **G-D** _(done 2026-05-03 — Dashboard v3 + relay)_ | 12-слотовый реестр, UI v3 за `FEATURES`, WS контракты `*.v1`, DSP OSC→Gateway, `sync.matrix.v1`, DSP HTTP control (:8082), bridge `POST /reboot`, системный reboot sequencer (`system-reboot.ts`). Runbook: [`dashboard-v3.md`](../ops/dashboard-v3.md). Gate: [`g-d-dashboard-gate.ps1`](../../scripts/g-d-dashboard-gate.ps1) + `smoke_dashboard_v3_protocol.mjs`. Отдельная **ESP32 capacity / 12-device matrix** валидация остаётся в `gateway-v2-tech-design` Phase D. | Клиенты получают v1 сообщения при живом DSP; reboot и session relay проверены smoke |

**Зависимость:** **G0** логически блокирует смысл G-A, если вход остаётся event-driven штормом.

### 6.3 Дорожка D — DSP Engine (целевой зал)

| ID | Содержание | Критерий выхода |
|----|------------|-----------------|
| **D0** _(done 2026-05-03)_ | Репозиторий / пакет `apps/dsp-engine/` (или согласованное имя): один процесс, множественные LSL inlet, конфиг устройств | 12 inlet в одном процессе в тесте; запись в `var/` по политике. Gate: [`scripts/d0-dsp-engine-gate.ps1 -Mode mock|hybrid`](../../scripts/d0-dsp-engine-gate.ps1), runbook: [`docs/ops/d0-d1-dsp-engine.md`](../ops/d0-d1-dsp-engine.md). |
| **D1** _(done 2026-05-03)_ | Модули признаков: качество, bandpower, артефакты (минимум для сцены) | Выход на батч 30 Hz к Gateway. Измерение фактической частоты на проводе: [`apps/dsp-engine/tests/smoke_d1_bundle_rate.py`](../../apps/dsp-engine/tests/smoke_d1_bundle_rate.py). |
| **D2** | Neurosync (PLV / wPLI / coherence по политике), чтение `sync-groups.json` | Sync matrix без полного O(n²) если не нужно |
| **D3** | Интеграция с Gateway: замена разрозненных скриптов на один продакшен-процесс в `start-services` / runbook | Документированный один процесс в зале |

**Зависимость:** **D0–D1** можно начинать параллельно с **G-A**, но **полный зал без сырого LSL в Gateway** завершится после **D3** и переключения ingress.

### 6.4 Дорожка C — Контракты и клиенты

| ID | Содержание | Критерий выхода |
|----|------------|-----------------|
| **C0** | Зафиксировать **один** TD-контракт на шоу в доке + флаги | Страница в `docs/protocols/` или ссылка из [gateway-websocket-api.md](../protocols/gateway-websocket-api.md) |
| **C1** | Dashboard: команды на правильный модуль в fleet | E2E тест руками по runbook |
| **C2** | TouchDesigner: патч под выбранный контракт | Репетиция ≥60 мин @30 FPS |

### 6.5 Дорожка O — Операции и безопасность

| ID     | Содержание                                                     | Критерий выхода                                           |
| ------ | -------------------------------------------------------------- | --------------------------------------------------------- |
| **O0** | Preflight: fleet health + «DSP видит N потоков» + один кадр TD | Один скрипт или чеклист в `docs/ops/`                     |
| **O1** | Threat model: WS, fleet HTTP, bind localhost в зале            | Короткий документ в `docs/ops/` или секция здесь + ссылка |

---

## 7. Зависимости между дорожками (порядок «когда что»)

```mermaid
flowchart LR
  E0[E0 Edge 1x3] --> E1[E1 Multi-bridge]
  E1 --> G0[G0 Gateway batch ingress]
  E1 --> D0[D0 DSP Engine skeleton]
  D0 --> D1[D1 DSP features]
  G0 --> GA[G-A Frame pipeline]
  D1 --> G0
  D1 --> D2[D2 Neurosync]
  GA --> GC[G-C Observability]
  D2 --> D3[D3 Replace fragmented DSP]
  D3 --> O0[O0 Preflight]
  GC --> O0
  E2[E2 Edge ops] -.-> E1
  C0[C0 Contracts] -.-> GA
```

**Минимальный критический путь к первому «гладкому» залу:** `E0 → E1 → G0 → D0/D1 → G-A`, затем наблюдаемость и preflight.

---

## 8. Definition of Done (архитектура зала)

Считаем архитектуру **внедрённой для спектакля**, когда одновременно:

1. **Edge:** топология 4×3 (или утверждённая альтернатива после E0) держит сессию по критериям E3.  
2. **DSP:** один процесс забирает все сырые LSL спектакля; Gateway **не** требует собственных inlet сырого EEG для этого сеанса.  
3. **Gateway:** работает кадровый контур (≥30 FPS фактически) с QoS; есть health-сигналы.  
4. **Клиенты:** Dashboard и TD работают по **задокументированному** одному канону.  
5. **Ops:** preflight пройден, логи в `var/logs/` подтверждают прогон.

Полный чеклист Gateway v2: [gateway-v2-tech-design.md](gateway-v2-tech-design.md) §Definition of done.

---

## 9. Указатель документации (глубина)

| Тема | Документ |
|------|----------|
| Лабораторный запуск / остановка пайплайна (единый runbook) | [../ops/lab-pipeline-runbook.md](../ops/lab-pipeline-runbook.md) |
| Сценический SLO, принципы зала | [spectacle-target-architecture.md](spectacle-target-architecture.md) |
| Масштаб 12, G0–G3, fleet | [esp32-roadmap-12-devices.md](esp32-roadmap-12-devices.md) |
| Кадр, QoS, фазы Gateway | [gateway-v2-tech-design.md](gateway-v2-tech-design.md) |
| Абстрактный dataflow + legacy CLI | [system-dataflow.md](system-dataflow.md) |
| Статус измерений ESP32 multi-device | [esp32-multi-device-pipeline.md](../research/esp32-multi-device-pipeline.md) |
| WebSocket API | [gateway-websocket-api.md](../protocols/gateway-websocket-api.md) |
| G-A frame mode + gate | [g-a-frame-pipeline.md](../ops/g-a-frame-pipeline.md) |
| Золотые правила | [../ops/GOLDEN_RULES.md](../ops/GOLDEN_RULES.md) |
| Внешний детальный план Kimi (модули A–E, порты UI) | Сводка в [spectacle-target-architecture.md](spectacle-target-architecture.md) §0; полный текст — у автора в `.kimi/plans/` — рекомендуется копия в `docs/research/` для git |

---

## 10. История изменений (master)

| Дата | Изменение |
|------|-----------|
| 2026-05-02 | Первая версия: консолидация spectacle, roadmap, gateway-v2, разруливание ingress. |
| 2026-05-03 | **E0:** добавлены `scripts/e0-edge-gate.ps1`, `docs/ops/e0-edge-gate.md`, флаги `--min-streams` / `--max-gaps` в `validate-esp32-lsl.py` для повторяемой проверки 1×ESP×3 по LSL. |
| 2026-05-03 | **E0:** `validate-esp32-lsl.py` — амплитуда по каналам по умолчанию warn-only; `--strict-amplitude` / `e0-edge-gate -StrictAmplitude` для прежнего строгого режима. |
| 2026-05-03 | **E1:** fleet порт оркестратора выровнен на **18888**; `-FleetPort`; `com-port-guard` с корректным control-портом; пример JSON 2×модуль; `e1-multi-bridge-gate.ps1`; `GATEWAY_FLEET_CONTROL_URL` в Gateway `SystemMonitor`. |
| 2026-05-03 | G0 (Phase 0) выполнено: DSP шлёт OSC bundle на Gateway (порт 7000) с частотой `osc.frame_rate_hz` (default 30 Hz, флаг `osc.bundle_mode`); один кадр для 12 устройств автоматически разбивается на несколько bundle ≤ MTU 1400 B (`MAX_BUNDLE_BYTES` в `osc_sender.py`). Unifier coalescит `dsp.bandpower` и `sync.matrix` через `GATEWAY_FRAME_INTERVAL_MS` (default 33). TD-канал остаётся per-message на 7002. Конфликт OSC-портов между `apps/dsp-engine/config.json` и `scripts/start-services.ps1` снят. Smoke: `apps/dsp-engine/tests/smoke_g0_bundle.py`. |
| 2026-05-03 | **Архитектура edge:** ADR-001 — MAC allowlist живёт на хосте (профиль оркестратора + `ESP32_TARGET_MACS`), `KNOWN_MACS[]` и `is_known_mac()` удалены из прошивки (`apps/esp32-firmware/main/app_main.c`). Новая гарнитура добавляется правкой профиля без перепрошивки. См. [adr/ADR-001-host-mac-policy.md](adr/ADR-001-host-mac-policy.md). |
| 2026-05-03 | **LED v2.0 включён:** `app_main.c` теперь использует `neiry_led.c` (15 sys-состояний + 6 flash-событий + rainbow на STREAMING_3) через `recompute_led_state()` каждые 50 мс. До этого `neiry_led.c` был мёртвым кодом, а app_main.c вёл свой 6-state движок. JSONL `diag.state` сохранён для совместимости. Спека: [`docs/ops/esp32-led-indication.md`](../ops/esp32-led-indication.md). |
| 2026-05-03 | **E1 done:** оркестратор: запуск Python-реле через `ProcessStartInfo.ArgumentList` (фикс пробела в `LAB Neiry`), авто-fallback fleet HTTP `18888 → 18889..18892` при URL ACL коллизии, поиск `python.exe` через `Get-Command`, обязательная сборка `dist/index.js`. |
| 2026-05-03 | **E2 done:** `scripts/preflight-edge.ps1` и `scripts/fleet-observe.ps1`; runbook [e2-edge-observability.md](../ops/e2-edge-observability.md) с критериями (`fleet.ok ≥ 95 %`, `MaxSilenceMs ≤ 3000`, `AvgPps ≥ 150` per active device). |
| 2026-05-03 | **D0 / D1 done:** DSP Engine теперь матчит LSL inlet по 4-hex mac-суффиксу (совпадает и с bridge `Neiry-<moduleId>-<mac4>`, и с `Neiry-mock-<mac4>`); `LSLMultiReader.connect_all()` — один общий `resolve_streams()`. `SessionRecorder` всегда пишет в репозиторный `<repo>/var/data/sessions/` (или `DSP_RECORDER_DIR`). `main.py` каждую секунду печатает машинно-читаемую `[stats] {json}`-ленту, добавлены env `DSP_AUTO_RECORD=1` и `DSP_CONNECT_TIMEOUT`. Mock-генератор: `--n-devices 1..12 --name-template Neiry-mock-{mac4}`, читает `apps/dsp-engine/config.json`. Gate: [`scripts/d0-dsp-engine-gate.ps1`](../../scripts/d0-dsp-engine-gate.ps1) (`-Mode mock|hybrid`, парсит `[stats]`, валидирует recorder-сессию по `MinSamplesPerDevice`, гоняет [`smoke_d1_bundle_rate.py`](../../apps/dsp-engine/tests/smoke_d1_bundle_rate.py) на gateway-порту). Runbook: [`docs/ops/d0-d1-dsp-engine.md`](../ops/d0-d1-dsp-engine.md). |
| 2026-05-03 | **G-A done:** `td.frame.v1` + `GATEWAY_V2_FRAME_MODE` / `GATEWAY_FRAME_RATE_HZ`; Dashboard на кадре; legacy `dsp.bandpower`/`sync.matrix` на WS отключены в frame mode; `statusDelta` — дельта, snapshot при новом WS; OSC batch hooks в Gateway; gate [`g-a-frame-gate.ps1`](../../scripts/g-a-frame-gate.ps1) + [`smoke_ga_frame.mjs`](../../apps/gateway/tests/smoke_ga_frame.mjs); bridge `GatewayClient` backoff + `/health.gateway`; опционально `GATEWAY_SKIP_LSL` / `GATEWAY_SKIP_SYSTEM_MONITOR` для smoke. Runbook: [`g-a-frame-pipeline.md`](../ops/g-a-frame-pipeline.md). Протокол: [`gateway-websocket-api.md`](../protocols/gateway-websocket-api.md). |
| 2026-05-03 | **G-A.5 done:** per-client WS outbound queue (`apps/gateway/src/websocket-server.ts`): latest-only для `td.frame.v1`, FIFO 512 для прочих broadcast/sendTo, soft backpressure 75% от 4 MiB `bufferedAmount`, без terminate при переполнении буфера как раньше. |
| 2026-05-03 | **G-B done:** WS P0/P1/P2 lanes + `getTransportQoSCounters()` + P2 pressure cap; DSP `compact_gateway` / env `GATEWAY_OSC_COMPACT_MODE` → `/neiry/compact/v1` JSON; Gateway `Unifier` разбор compact. |
| 2026-05-03 | **G-D done (Dashboard v3):** фичи в `apps/dashboard/src/lib/features.ts`; протокол и сторы; DSP `send_json_to_gateway` + `control_server`; Gateway `Unifier` OSC v1 + `sync.matrix.v1` tick; `system-reboot.ts`; CLI IPC `disconnect_all` / `ble_rescan`; smokes + `g-d-dashboard-gate.ps1`. |
| 2026-05-03 | **G-C.5 done:** `GatewayDegradationController` + `FrameClock.setRateHz` + `FrameAssembler.setFpsTarget` / `setSyncBandsReduced` + `GatewayWebSocketServer.setGc55TransportDegraded`; health payload `degradation` block; env `GATEWAY_AUTO_DEGRADE`; Dashboard `degrade` badge. |
| 2026-05-03 | **G-C done (observability only):** `gateway.health.v1` 1 Hz (P0) + JSONL append `var/logs/gateway/run-<iso>.jsonl`; envs `GATEWAY_HEALTH_INTERVAL_MS` / `GATEWAY_HEALTH_LOG_DIR` / `GATEWAY_SKIP_HEALTH`; `FrameClock.getStats().jitterMs`; `Unifier.getDeviceFreshness()`; `GatewayWebSocketServer.getOutboundMetrics()`; `SystemMonitor.checkESP32Fleet()` пробрасывает `silenceMs/discovered/connected/packets`; Dashboard `Sidebar` блок Gateway Health. Gate: [`scripts/g-c-health-gate.ps1`](../../scripts/g-c-health-gate.ps1) — `smoke_gc_health.mjs` (≥5 msg + ≥5 JSONL lines) + регрессия `smoke_ga_frame.mjs` (≥25 Hz). Runbook: [`g-c-observability.md`](../ops/g-c-observability.md). Авто-деградация выделена отдельной строкой G-C.5 (next). |
| 2026-05-04 | **ESP primary ingress (лаб):** `start-services.ps1` по умолчанию без CLI, с ESP fleet; `-WithCli` / `-NoEsp`. Bridge шлёт `esp32.event` с `moduleId`; `device.state` / Unifier — `source` + приоритет ESP над CLI. Dashboard: `scope: fleet` (`fleet.start` / `fleet.stop` / `fleet.reboot_module`), панель ESP Fleet, badge модуля на карточке, `commandStore` + `command.ack` до 15s. Runbook: [`refactor-esp32-primary-pipeline.md`](../ops/refactor-esp32-primary-pipeline.md). |

---

*При существенном изменении целевой топологии или фаз — обновляйте этот файл и строку в §10 в том же PR.*
