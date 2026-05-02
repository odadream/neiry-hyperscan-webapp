# Целевая архитектура для спектакля (live)

**Единая точка входа по всей планируемой системе (дорожки, фазы, текущее vs целевое):** [planned-architecture-master.md](planned-architecture-master.md).

**Назначение:** единая целевая картина для **живого показа** — предсказуемая задержка, отказоустойчивость, понятные роли оператора и TD, масштаб до **12 гарнитур** без Windows BLE в критическом контуре.  
**Аудитория:** разработчики и агенты с нулевым контекстом — читать вместе с [esp32-roadmap-12-devices.md](esp32-roadmap-12-devices.md), [gateway-v2-tech-design.md](gateway-v2-tech-design.md), [system-dataflow.md](system-dataflow.md).

**Термин «спектакль»:** один сеанс с фиксированным SLO (не лабораторный ad-hoc). Отличия от лаба: жёсткий приоритет **control > preview > analytics**, деградация по политике, а не по ощущениям.

---

## 0. Согласование с планом Kimi (`captain-marvel-punisher-static`)

Ранее целевой контур в этом файле **не** сверялся с внешним планом. Полная детализация (модули DSP A–E, OSC-порты, UI дашборда, протокол команд, milestones) лежит у автора в:

`C:\Users\daler\.kimi\plans\captain-marvel-punisher-static.md`

**Ключевые решения из того плана**, которые **должны** быть отражены в спектакль-архитектуре репозитория (и ниже учтены):

| Решение | Суть |
|---------|------|
| **Единый DSP Engine (один Python-процесс)** | Все **12× LSL inlet** сырья в **одном** процессе `pylsl` — явная защита от multicast / discovery конфликтов Windows при множестве независимых Python child (см. также `AGENTS.md`). |
| **Gateway не читает LSL в целевом состоянии** | Ingest LSL только в DSP Engine; Gateway получает **уже агрегированные** признаки/статус (**OSC**, например порт **7003**) и **крупные структуры** (sync matrix) по каналу, удобному для батча (**WebSocket** от DSP или от нормализатора рядом с DSP — уточняется при реализации). Роль Gateway: **state unifier + WS в Dashboard/TD + command relay**. |
| **Команды на ESP** | Dashboard → Gateway (WS) → **маршрутизация на нужный bridge** (fleet / HTTP к оркестратору, см. уже существующий multi-bridge сценарий) → **serial JSON** на конкретный ESP32. |
| **Конфиг нейросинхра** | Dashboard пишет группы пар (например `var/config/sync-groups.json`); DSP читает и считает только нужные пары — меньше лишней нагрузки на сцене. |
| **Запись сессий** | Единый модуль в DSP Engine (или рядом): сырьё + JSONL признаков в `var/data/...` по согласованной схеме имён файлов. |

Если план из `.kimi` станет командным источником, имеет смысл **скопировать его в** `docs/architecture/archive/` или `docs/research/` (с датой) — чтобы он жил в git, а не только на одной машине.

---

## 1. Принципы (неготиируемые)

| # | Принцип | Смысл |
|---|----------|--------|
| P1 | **Один канонический ingestion в зале** | BLE → **только ESP32 fleet** → bridge → LSL сырья. Путь `apps/cli` + Windows BLE — **не** в критическом контуре спектакля; допускается как **репетиционный / parity / аварийный** tier. |
| P2 | **Сырой EEG и признаки разделены, но LSL — один приёмник** | До DSP: только **N bridge → LSL outlets** (короткий контур). Весь сырой **12 потоков** забирает **один** DSP Engine (см. §0). Bandpower / sync / качество — **bounded** контуры с известным Hz и backpressure внутри DSP и на входе Gateway. |
| P2b | **Gateway без собственных LSL inlet в зале** | Целевое состояние: Gateway **не** конкурирует с DSP за `pylsl` на сырых потоках; см. §0 и фазу 3 в плане Kimi. |
| P3 | **Кадр для сцены, не шторм событий** | TD и визуальные клиенты получают **фиксированный кадр** (30 FPS MVP, 60 где возможно), см. [gateway-v2-tech-design.md](gateway-v2-tech-design.md). |
| P4 | **Идентичность устройства сквозь стек** | Один стабильный `deviceId` (MAC или label из инвентаря) от прошивки до LSL outlet до Gateway до TD. |
| P5 | **Много ESP = много процессов** | Один `esp32-bridge` на модуль; `ESP32_MODULE_ID` в именах LSL; оркестратор поднимает fleet; на Windows — **раздельные деревья процессов** для LSL (см. `AGENTS.md`). |
| P6 | **Наблюдаемость = часть спектакля** | До начала: health всех модулей зелёный; во время: деградация видна оператору и в логах `var/`. |

---

## 2. Логическая архитектура (целевое состояние)

```mermaid
flowchart TB
  subgraph edge [Зал / ближний к гарнитурам]
    HB1[Headband x12]
    ESP[ESP32-C5 fleet N x 3 слота]
    HB1 --> ESP
  end

  subgraph host [Шоу-сервер или стойка]
    ORCH[Multi-bridge orchestrator]
    REL[Python serial relay xN опционально]
    BR[esp32-bridge xN процессов]
    ESP --> REL
    REL --> BR
    ORCH --> REL
    ORCH --> BR
  end

  subgraph streams [Потоки данных]
    LSLRAW[LSL raw 12 streams Neiry-mX-*]
    DSP[DSP Engine один процесс pylsl 12 inlets + A-E модули]
    BR --> LSLRAW
    LSLRAW --> DSP
  end

  subgraph control [Плоскость управления]
    FC[Fleet control HTTP :18888]
    GW[apps/gateway без LSL raw в зале]
    ORCH --> FC
    BR --> GW
    FC --> GW
    GW --> ORCH
  end

  subgraph ui [Потребители]
    DASH[Dashboard оператор]
    TD[TouchDesigner]
    GW --> DASH
    GW --> TD
    DSP --> TD
    DSP --> GW
  end

  subgraph obs [Наблюдаемость]
    LOG[var/logs JSONL]
    GW --> LOG
    BR --> LOG
  end
```

**Разделение плоскостей:**

- **Данные сырья:** ESP → bridge → LSL (binary/JSONL по контракту).  
- **Признаки:** **один** DSP Engine забирает все LSL → внутренние модули (фильтры, bandpower, качество, артефакты, neurosync, запись) → **батч** в Gateway и **OSC** в TD где уместно (не per-sample шторм — см. Phase 0 в gateway-v2 и план Kimi).  
- **Управление:** Dashboard / пульт → Gateway WS → **маршрут на конкретный bridge** (fleet / оркестратор) → serial JSON на ESP; fleet HTTP `:18888` для health.  
- **Сцена:** TD: **OSC** для bandpower/quality/status по адресам вида `/neiry/<label>/...` и **WS** для тяжёлой sync matrix (как в плане Kimi); при внедрении `td.frame.v1` — один канонический кадр на шоу по решению команды.

---

## 3. Топология развёртывания (рекомендуемая)

| Узел | Роль | Примечание |
|------|------|------------|
| **ESP fleet** | 4× модуля по 3 гарнитуры = 12 | Радиус BLE; USB к одной машине или распределённо + один «агрегатор» LSL |
| **Orchestrator** | `scripts/esp32-multi-bridge-orchestrator.ps1` + JSON profile | Старт/stop relay+bridge; fleet health |
| **Show server** | Node: `apps/gateway` + при необходимости отдельный процесс DSP | CPU и сеть; не смешивать два pylsl parent |
| **Operator station** | `apps/dashboard` | Подключение к тому же Gateway |
| **TD machine** | TD + опционально локальный OSC/WS | Стабильная сеть; отдельный порт-контракт из [gateway-websocket-api.md](../protocols/gateway-websocket-api.md) / [osc-lsl/README.md](../osc-lsl/README.md) |

Минимум для MVP спектакля: **1 ESP + 1 bridge + gateway + TD**; масштаб до 12 — только добавление модулей и строк профиля, без смены модели.

---

## 4. SLO для спектакля (предложение зафиксировать)

| Метрика | MVP | Комментарий |
|---------|-----|----------------|
| Кадр в TD | 30 FPS | `td.frame.v1` или один выбранный OSC compact path |
| End-to-end к признакам | ≤ 100 ms типично | См. бюджет в gateway-v2; сырой EEG может быть быстрее, bandpower — медленнее |
| Потеря связи с одной гарнитурой | Деградация, не stop всего шоу | Политика в Gateway: degraded mode |
| Подготовка к входу | Все модули `healthy` в fleet `/health` | Блокирующий preflight |

Точные числа утверждаются продюсером/хореографией; документ фиксирует **место**, куда их записать.

---

## 5. Что уже есть в репозитории (опора)

| Блок | Где |
|------|-----|
| ESP multi-device, лимиты NimBLE | [esp32-multi-device-pipeline.md](../research/esp32-multi-device-pipeline.md) |
| Масштаб 12 через N ESP | [esp32-roadmap-12-devices.md](esp32-roadmap-12-devices.md) |
| Кадровый Gateway, QoS, TD/OSC | [gateway-v2-tech-design.md](gateway-v2-tech-design.md) |
| Команды с дашборда | [gateway-websocket-api.md](../protocols/gateway-websocket-api.md) |
| Золотые правила LSL/Windows | `AGENTS.md`, [GOLDEN_RULES.md](../ops/GOLDEN_RULES.md) |
| Flash / COM | [esp-flash-and-debug-protocol.md](../ops/esp-flash-and-debug-protocol.md), [com-port-lock-protocol.md](../ops/com-port-lock-protocol.md) |

---

## 6. Целевой backlog архитектуры (кратко)

1. **Закрепить канон:** спектакль = ESP path; CLI path = вне critical path (док + runbook).  
2. **Ввести `apps/dsp-engine/` (или эквивалент)** — один процесс, 12 LSL inlet, модули по плану Kimi; не плодить второй `pylsl` на сырых потоках в Gateway.  
3. **Gateway:** убрать зависимость от собственных LSL child для сырья в зале; вход с DSP (OSC + WS для sync); сохранить command relay на bridge fleet.  
4. **Свести TD к согласованному контракту** (OSC + WS sync matrix **или** только `td.frame.v1` после миграции).  
5. **Реализовать/дожать Phase 0 gateway-v2:** batch кадра, иначе event storm съест QoS.  
6. **Preflight скрипт:** fleet health + «DSP Engine видит 12 inlet» + один кадр в TD dry-run.  
7. **Threat model** для control HTTP/WS и fleet API в зале.  
8. **Опционально:** импортировать полный текст `captain-marvel-punisher-static.md` в `docs/` (копия в git), чтобы план не терялся на одной машине.

---

## 7. Нецели (явно вне этой целевой архитектуры)

- Замена TouchDesigner как primary stage renderer.  
- Синхронизация «абсолютного времени» между ESP без отдельного проекта (MVP — LSL `local_clock`).  
- Полный отказ от LSL в пользу только OSC для сырого 250 Hz EEG на всех 12 каналах без отдельной оценки нагрузки.

---

*Документ можно расширять таблицей ролей (режиссёр / оператор / TD-оп) и конкретными портами под площадку — без изменения логической схемы выше.*
