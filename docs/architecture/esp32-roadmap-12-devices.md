# Roadmap: от 3 к 12 гаджетам (Neiry Headband Pro → LSL)

**Audience:** любой агент/разработчик с нулевым контекстом по репозиторию.  
**Scope:** ingestion через ESP32 BLE central + `esp32-bridge` + LSL/Gateway.

**Единый план архитектуры и реализации (включая Gateway и DSP):** [planned-architecture-master.md](planned-architecture-master.md).  
**Baseline (2026-05):** один ESP32-C5 в роли NimBLE central держит до **3** одновременных BLE-соединений (лимит `CONFIG_BT_NIMBLE_MAX_CONNECTIONS`). Три девайса уже подключаются; устойчивый **250 Hz на каждом** при трёх одновременно — открытый вопрос (см. [esp32-multi-device-pipeline.md](../research/esp32-multi-device-pipeline.md)).

---

## 0. Зачем «12» и что это значит физически

«12 гаджетов» **не помещаются** в одну стандартную конфигурацию NimBLE на текущем чипе как 12 одновременных ACL-централов к 12 перифериалам без смены роли/топологии. Реалистичные траектории:

| Цель | Суть | Когда выбирать |
|------|------|----------------|
| **A. 12 потоков EEG в одной машине** | Несколько ESP-модулей (каждый ≤3 headband) + агрегирующий софт | Нужна лабораторная/сценическая масштабируемость |
| **B. 12 устройств во времени** | ≤3 одновременно, ротация/очередь | Редкие измерения, не realtime на всех |
| **C. Смена железа** | ESP с большим ACL budget / другой SoC | Долгий R&D, сертификация, BOM |

Этот документ описывает **траекторию A** как основную для «12 одновременно», и **траекторию улучшения одного ESP** как обязательный этап перед покупкой/прошивкой второго модуля.

---

## 1. Навигация по репозиторию (минимум для старта)

| Что | Где |
|-----|-----|
| Прошивка | `apps/esp32-firmware/main/` (`app_main.c` + вспомогательные `.c`) |
| Сборка | `scripts/esp-idf-env.ps1` → `idf build` в `apps/esp32-firmware/` |
| Мост | `apps/esp32-bridge/src/` |
| Протокол serial | `docs/protocols/esp32-c5-bridge-protocol.md` |
| Текущий статус измерений | `docs/research/esp32-multi-device-pipeline.md` |
| **Локальный план одного ESP до multi-ESP** | [esp32-single-esp-prerequisites.md](esp32-single-esp-prerequisites.md) |
| Flash / COM / безопасность | `docs/ops/esp-flash-and-debug-protocol.md`, `docs/ops/com-port-lock-protocol.md` |

---

## 2. Фазы дорожной карты (глобально)

### Фаза G0 — «Один модуль, три слота, предсказуемые метрики»

**Цель:** на **одном** ESP стабилизировать 3-device сценарий по **числам**, не по ощущениям.

- Метрики: `pkt/s` и эквивалент Hz **по каждому MAC**; доля `diag.alert` / reconnect; задержка `stream.start` end-to-end.
- Технически: conn-param стабильность, неблокирующие FSM в прошивке, serial throughput (binary по умолчанию), bridge scheduling.
- **Выход из фазы:** см. критерии в [esp32-single-esp-prerequisites.md](esp32-single-esp-prerequisites.md) §5.
- **Автоматический LSL-gate (E0):** `scripts/e0-edge-gate.ps1` и [e0-edge-gate.md](../ops/e0-edge-gate.md) — обёртка над `validate-esp32-lsl.py` с `--min-streams 3`.

### Фаза G1 — «Агрегация 2× ESP = 6, 4× = 12»

**Цель:** несколько независимых serial-пайпов → единый LSL namespace без коллизий имён.

- **Архитектура:** `process-per-module` — один `esp32-bridge` процесс на COM-порт. Orchestrator (`scripts/esp32-multi-bridge-orchestrator.ps1`) запускает N bridge-процессов с изолированными env vars (важно: на Windows не смешивать два liblsl в одном Python parent — см. `AGENTS.md`).
- **Именование LSL:** префикс по **module id** (`Neiry-E2-e51c`) + суффикс по MAC. Реализовано через `ESP32_MODULE_ID` env var; канон лабораторных меток `E1/E2/E3` живёт в [docs/devices/esp32-edge-registry.json](../devices/esp32-edge-registry.json) и резолвится по EFUSE MAC ([runbook](../ops/esp32-edge-registry.md)).
- **Fleet control:** aggregated health endpoint `http://127.0.0.1:18888/health` проксирует статус всех модулей (параметр `-FleetPort` в `esp32-multi-bridge-orchestrator.ps1`; см. [e1-multi-bridge.md](../ops/e1-multi-bridge.md)).
- **Gateway:** уже поддерживает N LSL inlets динамически. `SystemMonitor` теперь опрашивает fleet control.
- **Время:** LSL `local_clock` (не требует внешнего sync для MVP).

**Статус 2026-05-02:**
- ✅ Bridge: `ESP32_MODULE_ID` + LSL naming prefix
- ✅ Orchestrator: `esp32-multi-bridge-orchestrator.ps1` с JSON profile
- ✅ Gateway: fleet health polling
- ✅ Validation: multi-stream `validate-esp32-lsl.py`
- ❌ Hardware test: не проведён (6 модулей доступны, но не подключены к COM портам)

### Фаза G2 — «Эксплуатация и наблюдаемость»

- Единая панель health: per-ESP `diag.tick`, per-device silence, serial backpressure.
- Runbook: кто какой COM держит, порядок старта (`scripts/start-services.ps1` / отдельные окна).
- Автотест: расширить `scripts/esp32-test-orchestrator.ps1` или добавить multi-COM профиль (без хрупкой зависимости от Gateway, если не нужен).

### Фаза G3 — «12+ и сцена»

- Разделение ролей: «ingestion fleet» vs «DSP / визуализация».
- Политики перегрузки: cap устройств, приоритет по MAC/label, деградация до JSONL-only на проблемном канале.
- Документация контрактов для сторонних клиентов: `docs/protocols/gateway-websocket-api.md` + ESP event schema.

---

## 3. Риски и решения «до кода»

| Риск | Митигация |
|------|-----------|
| USB bandwidth / CPU на хосте при 4× serial @ binary | Замерить `%CPU`, очереди; при необходимости разнести процессы по ядрам/машинам |
| LSL outlet explosion | Строгое именование + фильтры в валидаторах |
| Временная синхронизация между ESP | Зафиксировать требование MVP: «LSL local_clock only» vs «нужен общий маркер» |
| Операторские ошибки COM | `com-port-guard.ps1` + чеклист в runbook |

---

## 4. Что делать следующему агенту (порядок)

1. Прочитать [esp32-single-esp-prerequisites.md](esp32-single-esp-prerequisites.md) и закрыть **все** пункты до §5.  
2. Обновить метрики в `docs/research/esp32-multi-device-pipeline.md` после каждого заезда (таблица 3-device).  
3. Только после зелёного §5 — проектировать multi-ESP агрегатор (G1): процессы, имена LSL, сценарий запуска.  
4. Не начинать «покупку второго ESP» без автоматизированного smoke на **одном** (регрессия дороже железа).

---

## 5. Связанные документы

- [spectacle-target-architecture.md](spectacle-target-architecture.md) — **целевая архитектура для спектакля** (live): ingestion fleet, Gateway, TD, SLO.  
- [esp32-single-esp-prerequisites.md](esp32-single-esp-prerequisites.md) — **локальный** план одного ESP.  
- [esp32-multi-device-pipeline.md](../research/esp32-multi-device-pipeline.md) — текущие измерения и open issues.  
- [esp32-c5-ble-bridge-architecture.md](esp32-c5-ble-bridge-architecture.md) — черновой архитектурный контекст моста.
