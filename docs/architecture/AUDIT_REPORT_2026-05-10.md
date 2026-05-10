# Глубокий аудит системы Neiry Hyperscan WebApp

**Дата:** 2026-05-10  
**Аудитор:** Kimi Code CLI (Agent)  
**Ветка:** `refactor/esp32-primary-pipeline`  
**Цель:** Готовность к спектаклю с 12 гарнитурами  

---

## Резюме

| Категория | Оценка | Комментарий |
|-----------|--------|-------------|
| Архитектура | 🟡 7/10 | Целевая архитектура чёткая, 12-device config готов, но критический путь E3 не полон |
| Производительность | 🟡 6/10 | Frame pipeline 30 Hz stable, но ESP rate cap ~95–125 Hz на 3 устройствах |
| Надёжность | 🟡 6/10 | Lab-ready, не spectacle-ready. Нет auto-recovery, SPOF на ESP |
| Тестовое покрытие | 🟡 5/10 | Smoke gates + live audit OK, но нет unit tests, 12-device не валидировано на железе |
| Кодовое качество | 🟢 8/10 | Strict TS, lint чистый, хорошая документация, но 18 dirty файлов |

**Вердикт:** Система требует **1–2 дня hardening** перед первым спектаклем. Критические блокеры исправлены в ходе аудита; оставшиеся риски управляемы через runbooks и fallback процедуры.

---

## Исправления в ходе аудита (Applied Fixes)

### 1. E3 — Деградация при обрыве гарнитуры (P0)
**Файл:** `apps/gateway/src/unifier.ts`  
**Проблема:** При `device.disconnected` от ESP32 устройство оставалось в `FrameAssembler` со старыми bandpower значениями. TD продолжал видеть "замороженные" данные. Sync pairs тоже не очищались.

**Fix:**
- `updateDevice()` теперь очищает `bandpower = null` при `connectionState === 'disconnected'`
- Вызывается `assembler?.forgetDevice(deviceId)`
- `syncPairs` фильтруются — удаляются пары с отключенным устройством
- Аналогичная логика в `onBridgeEvent` для надежности

**Проверка:** `npx tsc --noEmit` в `apps/gateway` — OK. Live audit — OK.

### 2. Fake impedance data (P0)
**Файл:** `apps/dsp-engine/src/main.py`  
**Проблема:** Каждые 10 секунд отправлялись фейковые impedance значения 250.0 kOhm для всех каналов. Оператор мог быть введен в заблуждение.

**Fix:** Блок impedance emission закомментирован с TODO до появления реальных данных.

**Проверка:** `python -m py_compile` — OK.

---

## Оставшиеся риски (Risk Register)

### 🔴 Красные — Блокеры или критические риски

| ID | Риск | Влияние | Митигация | Статус |
|----|------|---------|-----------|--------|
| R1 | **12-device hardware never tested** | Неизвестно, выдержит ли зал 12 гарнитур одновременно | Запуск `d0-dsp-engine-gate.ps1 -Mode mock` + lab soak с 4×ESP | Открыт |
| R2 | **ESP32 reset = 3 headsets offline** | SPOF: reset одного модуля отключает 3 гарнитуры, требуется ручной power-cycle | Использовать 4 модуля (N+1 redundancy), cold-start runbook | Открыт |
| R3 | **3-device rate cap 95–125 Hz** | Качество bandpower ниже заявленного 250 Hz на 3 устройствах с 1 ESP | 4×ESP по 3 гарнитуры = меньше нагрузки на модуль; conn-param-override в roadmap | Известно |
| R4 | **DSP not default in start-services** | Оператор может забыть `-WithDsp`, спектакль без DSP | Сделать `-WithDsp` default или добавить preflight check | Открыт |
| R5 | **No auto-recovery** | Health monitoring детектирует failures, но не восстанавливает автоматически | Ручной оператор + Dashboard degradation badge | Открыт |
| R6 | **Firmware vprintf race** | Serial corruption при rapid `emit_serial_json()` | `setvbuf` at boot, firmware fix требуется для полной стабилизации | Известно |

### 🟡 Жёлтые — Значимые риски

| ID | Риск | Влияние | Митигация |
|----|------|---------|-----------|
| Y1 | **Two TD contracts alive** | Frame mode + legacy OSC параллельно — путаница на сцене | Зафиксировать `td.frame.v1` как единственный канон |
| Y2 | **Neurosync PLV/wPLI/coherence** | `sync.py` — scaffolding, не реализовано | `rhythm_match` работает; остальное — P2 |
| Y3 | **Preflight manual checklist** | Operator error на T-24h/T-2h | `event-preflight-checklist.md` + training |
| Y4 | **PSScriptAnalyzer not installed** | Audit падает с major, но не влияет на runtime | `Install-Module PSScriptAnalyzer` |
| Y5 | **18 dirty files, 3 untracked** | Риск потери WIP (`sync.py`, `osc-agent-object-binding-api.md`) | Закоммитить или застэшить |
| Y6 | **Long-running branch** | `refactor/esp32-primary-pipeline` не merged в master | Merge before spectacle |
| Y7 | **Impedance UI hidden** | `FEATURES.impedanceUI: false`, но фейк-данные убраны | Включить UI когда реальные данные готовы |

### 🟢 Зелёные — Стабильные компоненты

| Компонент | Статус | Примечание |
|-----------|--------|------------|
| Gateway v2 frame pipeline | ✅ | 30 Hz stable, auto-degradation G-C.5, WS QoS G-B |
| DSP Engine D0/D1 | ✅ | 12 inlet config, bundle rate 30 Hz, `rhythm_match` sync |
| Fleet orchestrator E1 | ✅ | Multi-bridge, `/health`, `ESP32_MODULE_ID` tagging |
| Dashboard v3 | ✅ | 12-slot registry, sync graph, fleet panel |
| TypeScript compilation | ✅ | Strict mode, 0 errors |
| Live audit loop | ✅ | Static + live + hardware gates |
| Contracts | ✅ | 19 emits, 14 handlers, 3 commands |

---

## Архитектурный аудит

### Соответствие planned-architecture-master.md

| Фаза | Статус в документе | Статус в коде | Расхождения |
|------|-------------------|---------------|-------------|
| E0 | Done | ✅ | Gate `e0-edge-gate.ps1` проходит |
| E1 | Done | ✅ | Fleet orchestrator, `/health` 18888 |
| E2 | Done | ✅ | `preflight-edge.ps1`, `fleet-observe.ps1` |
| E3 | Open | 🟡 Исправлено частично | Device disconnect теперь чистит frame; нет политики для обрыва целого модуля |
| G0 | Done | ✅ | OSC bundles 30 Hz |
| G-A | Done | ✅ | `td.frame.v1`, `FrameClock` |
| G-B | Done | ✅ | P0/P1/P2 lanes, compact OSC |
| G-C | Done | ✅ | Health 1 Hz, JSONL logs |
| G-C.5 | Done | ✅ | Auto-degradation |
| G-D | Done | ✅ | Dashboard v3, DSP control HTTP |
| D0 | Done | ✅ | DSP Engine skeleton |
| D1 | Done | ✅ | Bandpower, bundle rate smoke |
| D2 | Open | 🟡 | `rhythm_match` работает; PLV/wPLI/coherence — scaffolding |
| D3 | Partial | 🟡 | `-WithDsp` в `start-services.ps1`, но не default |
| C0 | Open | 🔴 | Два TD контракта параллельно |
| C1 | Done | ✅ | Fleet commands через `command-executor.ts` |
| C2 | Open | 🔴 | TD патч не проверен ≥60 min |
| O0 | Open | 🟡 | Ручной чеклист, не скрипт |
| O1 | Open | 🟡 | Нет threat model |

### Ingress разделение

Gateway по умолчанию поднимает `LSLInletManager`, но:
- `GATEWAY_SKIP_LSL=true` отключает сырой LSL (используется в smoke gates)
- `start-services.ps1 -WithDsp` запускает DSP Engine, который забирает LSL
- ESP имеет приоритет над CLI в `device.state` (source check в `updateDevice`)

**Рекомендация:** Для спектакля всегда запускать с `-WithDsp` и документировать, что `GATEWAY_SKIP_LSL` используется только для headless audit.

---

## Аудит производительности

### EEG Data Rate

| Конфигурация | Rate | Статус |
|--------------|------|--------|
| 1 device × 1 ESP | ~250 Hz | ✅ Stable |
| 2 device × 1 ESP | ~250 Hz | ✅ Stable |
| 3 device × 1 ESP | ~95–125 Hz | ⚠️ Bottleneck |
| 12 device × 4 ESP | Неизвестно | 🔴 Не тестировано |

### Gateway Frame Pipeline

- `FrameClock` target: 30 Hz (configurable через `GATEWAY_FRAME_RATE_HZ`)
- Auto-degradation floor: 15 Hz (nominal / 2)
- WS outbound: 4 MiB soft cap, P2 pressure-aware
- Live audit smoke: ≥25 Hz проходит

### DSP Engine Bundle Rate

- `osc.frame_rate_hz`: 30 Hz
- `MAX_BUNDLE_BYTES`: ≤1400 B (MTU-safe)
- `bundle_mode`: true (Gateway channel), TD channel — per-message
- D1 bundle rate smoke: проходит через `d0-dsp-engine-gate.ps1`

### Memory / Leak Patterns

| Компонент | Finding | Статус |
|-----------|---------|--------|
| Gateway WS `pending` Map | Очищается при `removeClient` | ✅ |
| Gateway intervals | Очищаются в `stop()` | ✅ |
| `unifier.ts` `devices` Map | Не очищается при disconnect | 🟡 Minor — bounded by device count |
| `FrameAssembler` | `forgetDevice()` теперь вызывается | ✅ Fixed |
| Bridge `send()` | Проверяет `socket.destroyed` | ✅ Fixed 2026-05-01 |

---

## Аудит надёжности

### Graceful Degradation

- `GatewayDegradationController`: 3 плохих / 5 хороших интервалов hysteresis
- Действия: FPS÷2, sync bands 4→1, P2 cap=48
- **Недостаток:** Нет политики для полного отказа ESP-модуля (3 гарнитуры одновременно)

### Failure Modes

| Сценарий | Поведение | Recovery |
|----------|-----------|----------|
| Headband disconnect mid-show | Frame теперь очищает bandpower (fix applied) | Ручной reconnect через Dashboard |
| ESP32 reset | Все 3 гарнитуры offline, LED solid | Ручной power-cycle каждой гарнитуры |
| BLE bonding conflict | 0 services, невозможно подключиться | `hotswap.py pair/switch` |
| Bridge serial disconnect | Graceful shutdown, таймеры очищаются | Рестарт через orchestrator |
| Gateway crash | WS disconnect, Dashboard теряет связь | Авто-реконнект Dashboard |

### Observability

- `gateway.health.v1` 1 Hz broadcast ✅
- Fleet health `/health` — `fleet.ok ≥ 95%` ✅
- Dashboard degradation badge ✅
- **Недостаток:** Нет automated alerts (только логи и UI)

---

## Анализ git-истории

### Текущее состояние
- **Ветка:** `refactor/esp32-primary-pipeline`
- **Dirty files:** 15 (изменения в Gateway, Dashboard, DSP, docs)
- **Untracked:** 3 (`apps/dsp-engine/src/sync.py`, `test_sync_rhythm_match.py`, `docs/protocols/osc-agent-object-binding-api.md`)
- **Последний коммит:** `70a42fc fix(layer4): stabilize OSC backloop validation on Windows`

### Активные ветки
- `feat/dsp-engine-12-devices` — merged в текущую
- `feat/esp32-multi-device` — merged
- `feat/dashboard-v3` — merged
- `refactor/esp32-primary-pipeline` — текущая, не merged в master

### Риск
Long-running branch без merge в master = риск конфликтов и сложности при rollback на площадке.

**Рекомендация:** Merge `refactor/esp32-primary-pipeline` в master после фиксации dirty files.

---

## Тестовое покрытие

### Что тестировано

| Тест | Статус |
|------|--------|
| `e0-edge-gate.ps1` | ✅ 1 ESP × 3 |
| `e1-multi-bridge-gate.ps1` | ✅ Multi-bridge orchestrator |
| `g-a-frame-gate.ps1` | ✅ Frame pipeline ≥25 Hz |
| `g-c-health-gate.ps1` | ✅ Health + observability |
| `g-d-dashboard-gate.ps1` | ✅ Dashboard v3 protocol |
| `d0-dsp-engine-gate.ps1` | ✅ Mock + hybrid LSL |
| `audit.ps1 -StaticOnly` | ✅ 0 blocker, 1 major (PSLint) |
| `audit.ps1` (live) | ✅ Services up, smoke passes |

### Что НЕ тестировано

| Тест | Приоритет |
|------|-----------|
| 12-device end-to-end (mock) | P0 — запустить `lsl-mock-generator.py --n-devices 12` |
| 12-device hardware soak | P0 — требует lab |
| TD rehearsal ≥60 min | P1 — блокер для сцены |
| Gateway stress (100+ WS clients) | P2 |
| Battery soak automated gate | P2 — nightly test есть, не интегрирован |
| Unit tests для core модулей | P2 — нет ни одного `*.test.ts` |

---

## Рекомендации к действию

### Немедленно (до следующей репетиции)
1. [x] **Исправить E3** — disconnect cleanup (сделано)
2. [x] **Убрать fake impedance** (сделано)
3. [ ] **Закоммитить WIP:** `sync.py`, `osc-agent-object-binding-api.md`, изменения в Gateway/DSP
4. [ ] **Запустить 12-device mock gate:** `python lsl-mock-generator.py --n-devices 12` + `d0-dsp-engine-gate.ps1`
5. [ ] **Сделать `-WithDsp` default** в `start-services.ps1` или добавить preflight warning

### До спектакля (T-7 days)
6. [ ] **Hardware soak 4×ESP × 3 headsets** — минимум 60 минут непрерывной работы
7. [ ] **TD contract lock:** Зафиксировать `td.frame.v1` как единственный канон, удалить legacy dual-path
8. [ ] **Preflight script O0:** Автоматизировать `event-preflight-checklist.md` в один PowerShell скрипт
9. [ ] **Merge ветки:** `refactor/esp32-primary-pipeline` → master
10. [ ] **Install PSScriptAnalyzer:** `Install-Module PSScriptAnalyzer -Scope CurrentUser`

### По возможности (T-1 day или в зале)
11. [ ] **Auto-recovery:** Auto-reboot stuck ESP модулей через fleet health polling
12. [ ] **Neurosync D2:** PLV/wPLI — только если требуется хореографией
13. [ ] **Threat model O1:** Для WS/fleet HTTP в зале (низкий риск при localhost)

---

## Приложение: Критический путь к спектаклю

```
[E0] 1×ESP×3 stable        ✅
[E1] Multi-bridge fleet    ✅
[G0] Batch OSC ingress     ✅
[D0] DSP Engine skeleton   ✅
[D1] Bandpower + features  ✅
[G-A] Frame pipeline       ✅
    ↓
[E3 fix] Disconnect cleanup       ✅ (done in audit)
[12-mock] 12-device mock validation  ⬅ NEXT
[TD lock] Single contract fix      ⬅ NEXT
[Hardware] 4×ESP×3 soak 60 min     ⬅ BEFORE SHOW
[Preflight] Automated checklist    ⬅ BEFORE SHOW
```

---

*Отчёт сгенерирован автоматически в ходе аудита. Для обновления — перезапустить `scripts/audit.ps1` и обновить разделы "Зелёные/Жёлтые/Красные".*
