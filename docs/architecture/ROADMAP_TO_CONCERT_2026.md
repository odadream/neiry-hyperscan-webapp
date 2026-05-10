# Roadmap: Neiry Hyperscan → Concert Ready

> Объединение аудита 2026-05-10 + пожелания пользователя + интеграция с TheaterTracker  
> Цель: рабочая система для спектакля с 12 гарнитурами, компактным дашбордом и 3D-визуализацией.

---

## Контекст

### Что уже есть (и работает)
- **Neiry Gateway v2** — frame pipeline 30 Hz, auto-degradation, WS QoS, health 1 Hz
- **DSP Engine D0/D1** — 12 inlet config, bandpower, `rhythm_match` sync
- **ESP32 Fleet E1** — multi-bridge orchestrator, 4×3 topology ready
- **TheaterTracker** — ArUco tracking, WebGL particles, EEG-reactive visuals
- **Интеграция Gateway ↔ Tracker** — уже работает через WS `ws://localhost:8081`, Tracker получает `td.frame.v1` и `dsp.bandpower`, влияет на частицы

### Что требует доработки
- Компактный операторский дашборд (без прокрутки, без боковых панелей)
- Единый CLI оркестратор (`neiry.ps1 start|stop|restart|status`)
- RSSI/signal quality lab tool — отдельный инструмент для оптимизации расстановки
- Расширение WS потока Gateway → Tracker (RSSI, battery, quality)
- 12-device hardware validation

---

## Архитектура целевого состояния

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                           ОПЕРАТОРСКАЯ СТАНЦИЯ                              │
├─────────────────────────────────────────────────────────────────────────────┤
│  ┌──────────────┐  ┌──────────────┐  ┌──────────────────────────────────┐  │
│  │ Neiry Compact│  │ Signal Lab   │  │ TheaterTracker WebGL             │  │
│  │ Dashboard    │  │ (RSSI opt)   │  │ (3D визуализация + EEG particles)│  │
│  │ 8081 / 5173  │  │ (отдельный   │  │ 8080                             │  │
│  │              │  │  порт/стран.)│  │                                  │  │
│  └──────────────┘  └──────────────┘  └──────────────────────────────────┘  │
└─────────────────────────────────────────────────────────────────────────────┘
                                      │
                    ┌─────────────────┼─────────────────┐
                    │                 │                 │
            ┌───────▼──────┐  ┌──────▼──────┐  ┌───────▼──────┐
            │   Gateway    │  │   Gateway   │  │   Theater    │
            │   WS 8081    │  │   OSC 7000  │  │   Tracker    │
            │   td.frame.v1│  │   compact   │  │   Server     │
            │   + RSSI ext │  │   /legacy   │  │   8080       │
            └───────┬──────┘  └──────┬──────┘  └───────┬──────┘
                    │                │                 │
            ┌───────▼──────┐  ┌──────▼──────┐         │
            │ DSP Engine   │  │  TouchDesigner│◄────────┘
            │ 12 LSL inlets│  │  (OSC 7400)  │     /api/objects
            │ OSC → Gateway│  │              │     (marker positions)
            └───────┬──────┘  └──────────────┘
                    │
            ┌───────▼──────────────────────────┐
            │  ESP32 Fleet (4 modules × 3 ACL) │
            │  USB → bridge → LSL outlets      │
            └──────────────────────────────────┘
```

### Gateway → Tracker WS расширение (Фаза 1)

Текущий `td.frame.v1` содержит:
```json
{
  "type": "td.frame.v1",
  "devices": [{"id": "...", "theta": 0.1, "alpha": 0.2, "beta": 0.3, "gamma": 0.4}],
  "sync": {...},
  "statusDelta": [{"id": "...", "state": "streaming", "battery": 87}]
}
```

**Расширение:** `statusDelta` уже содержит `battery`, но не `rssi` / `quality` / `packetLoss`.  
**Action:** Добавить поля в `DeviceStatus` → `FrameAssembler` → `td.frame.v1.statusDelta`.  
**Tracker side:** `app.js` уже парсит `statusDelta`, нужно добавить `rssi`/`quality` в `eegDeviceLabel` и визуализировать.

---

## Git + Test + Retro интеграция

Каждая фаза следует единому процессу:

```
┌─────────────┐    ┌─────────────┐    ┌─────────────┐    ┌─────────────┐
│   Branch    │───►│   Develop   │───►│ Test & Gate │───►│   Retro     │
│  feat/...   │    │   + Commit  │    │   + PR      │    │   + Merge   │
└─────────────┘    └─────────────┘    └─────────────┘    └─────────────┘
```

**Документы:**
- [Git Workflow](../ops/CONCERT_GIT_WORKFLOW.md) — branching, commits, PRs, tags
- [Test Plan](../ops/CONCERT_TEST_PLAN.md) — entry/exit criteria, gates per phase
- [Retro Template](../ops/CONCERT_RETROSPECTIVE_TEMPLATE.md) — what went well/wrong, metrics, action items

---

## Фазы разработки

### Фаза 0 — Foundation (1–2 дня)

**Цель:** стабилизировать кодовую базу перед feature-работой.  
**Git:** branch `feat/phase-0-foundation` от `concert/v1`  
**Test Plan:** [Phase 0 Entry/Exit](../ops/CONCERT_TEST_PLAN.md#phase-0--foundation)

| # | Задача | Файлы | Критерий выхода |
|---|--------|-------|-----------------|
| 0.1 | Закоммитить WIP | `sync.py`, `osc-agent-object-binding-api.md`, Gateway/DSP changes | 0 dirty files, 0 untracked |
| 0.2 | Merge ветки | `refactor/esp32-primary-pipeline` → `master` → `concert/v1` | CI (если есть) или audit проходит |
| 0.3 | Установить PSScriptAnalyzer | `Install-Module` | `audit.ps1` проходит с 0 issues |
| 0.4 | Единый CLI оркестратор | `scripts/neiry.ps1` | Аналог `stack.ps1`: `start`, `stop`, `restart`, `status` |
| 0.5 | `status` команда | `neiry.ps1 status` | Выводит: Gateway ✓/✗, Dashboard ✓/✗, DSP ✓/✗, ESP fleet ✓/✗ (N модулей), 12 гарнитур (connected/streaming), OSC потоки |

**Retro:** После merge — заполнить [Retro Template](../ops/CONCERT_RETROSPECTIVE_TEMPLATE.md) Phase 0, tag `concert/phase-0/v1.0.0`.

**`neiry.ps1 status` — target output:**
```
Neiry System Status
===================
Gateway        ws://localhost:8081        [OK]  frame=30Hz  clients=2
Dashboard      http://localhost:5173      [OK]  
DSP Engine     http://localhost:8082      [OK]  12 devices configured
ESP Fleet      http://localhost:18888     [OK]  4 modules
  Module E1    COM5                       [OK]  3/3 connected
  Module E2    COM6                       [OK]  3/3 connected
  Module E3    COM7                       [WARN] 2/3 connected
  Module E4    COM8                       [OK]  3/3 connected
Headsets       12 registered
  Streaming:   11/12
  Connected:   1/12 (label 7, idle)
  Disconnected: 0/12
OSC Ingress    port 7000                  [OK]  30Hz bundle
LSL Raw        12 outlets                [OK]
Health         degradation=inactive       [OK]
Cycle          runId=cycle-2026-05-...    [OK]
```

---

### Фаза 1 — Gateway → Tracker расширение (2–3 дня)

**Цель:** Tracker получает полную картину состояния гарнитур (RSSI, quality, battery, packet loss).  
**Git:** branch `feat/phase-1-tracker-rssi` от `concert/v1`  
**Test Plan:** [Phase 1 Entry/Exit](../ops/CONCERT_TEST_PLAN.md#phase-1--gateway--tracker-rssiquality-extension)

| # | Задача | Файлы |
|---|--------|-------|
| 1.1 | Добавить `rssi`, `quality`, `packetLossPercent` в `DeviceStatus` | `apps/gateway/src/frame-assembler.ts` |
| 1.2 | `Unifier` передавать `rssi`/`quality`/`stats` в `noteAssemblerStatus` | `apps/gateway/src/unifier.ts` |
| 1.3 | Gateway обновить `td.frame.v1` schema docs | `docs/protocols/gateway-websocket-api.md` |
| 1.4 | Tracker `app.js`: парсить новые поля из `statusDelta` | `theater-tracker/web/app.js` |
| 1.5 | Tracker: визуализировать quality на маркерах (цвет: зелёный/жёлтый/красный) | `theater-tracker/web/marker_gizmos.js` или `renderers.js` |
| 1.6 | Tracker: low-quality alert (маркирует маркер красным при `quality !== 'ok'`) | `theater-tracker/web/app.js` |

---

### Фаза 2 — Компактный Dashboard (3–5 дней)

**Цель:** Вся информация на одном экране без прокрутки.  
**Git:** branch `feat/phase-2-compact-dashboard` от `concert/v1`  
**Test Plan:** [Phase 2 Entry/Exit](../ops/CONCERT_TEST_PLAN.md#phase-2--compact-dashboard)

**Ждём:** список виджетов от пользователя.  
**Заложено:** 12-slot grid (4×3) + top status bar + bottom command bar.

| # | Задача | Примечание |
|---|--------|------------|
| 2.1 | Layout redesign: `apps/dashboard/src/` | CSS Grid / Flexbox, viewport-fit |
| 2.2 | 12-slot карточки устройств | Мини-карточка: label, state (LED), battery bar, rssi bar, dominant band color |
| 2.3 | Top status bar | System health, FPS, degradation badge, clock, runId |
| 2.4 | Bottom command bar | Connect All, Start All, Stop All, Reboot Module (dropdown), Emergency Stop |
| 2.5 | Fleet panel (inline, не sidebar) | 4 ESP модуля, каждый: 3 слота, MAC, COM, status |
| 2.6 | Sync matrix (inline, если место) | Cytoscape mini-graph или heatmap |

**Mockup концепция (без деталей виджетов):**
```
┌────────────────────────────────────────────────────────────────────┐
│ [🟢 HEALTH] [30 FPS] [DEGRADE: off] [cycle-2026-05-10]    14:32   │
├────────────────────────────────────────────────────────────────────┤
│  ┌────┐ ┌────┐ ┌────┐ ┌────┐ ┌────┐ ┌────┐ ┌────┐ ┌────┐...     │
│  │ 1  │ │ 2  │ │ 3  │ │ 4  │ │ 5  │ │ 6  │ │ 7  │ │ 8  │       │
│  │🟢STR│ │🟢STR│ │🟢STR│ │🟢STR│ │🟡CON│ │🟢STR│ │🔴DIS│ │🟢STR│       │
│  │🔋87│ │🔋92│ │🔋45│ │🔋78│ │🔋91│ │🔋33│ │ -- │ │🔋56│       │
│  │📶-42│ │📶-38│ │📶-55│ │📶-41│ │📶-40│ │📶-60│ │ -- │ │📶-44│       │
│  │ Θ  │ │ α  │ │ β  │ │ Θ  │ │ Θ  │ │ γ  │ │ -- │ │ α  │       │
│  └────┘ └────┘ └────┘ └────┘ └────┘ └────┘ └────┘ └────┘       │
├────────────────────────────────────────────────────────────────────┤
│ [E1 🟢] [E2 🟢] [E3 🟡] [E4 🟢]  │  [CONN ALL] [START ALL] [STOP ALL]│
└────────────────────────────────────────────────────────────────────┘
```

---

### Фаза 3 — RSSI / Signal Quality Lab Tool (3–4 дня)

**Цель:** Отдельный инструмент для поиска оптимальной конфигурации ESP/гарнитур в пространстве сцены.  
**Git:** branch `feat/phase-3-signal-lab` от `concert/v1`  
**Test Plan:** [Phase 3 Entry/Exit](../ops/CONCERT_TEST_PLAN.md#phase-3--signal-lab-rssi-optimization-tool)

| # | Задача | Архитектура |
|---|--------|-------------|
| 3.1 | Новый модуль `apps/signal-lab/` или `tools/signal-optimizer/` | Node/Python hybrid или чистый React |
| 3.2 | Читать два источника: Gateway WS + Tracker `/api/objects` | WS `localhost:8081` + HTTP `localhost:8080/api/objects` |
| 3.3 | Коррелировать `deviceId` ↔ `marker_id` через конфиг | `var/config/signal-lab-mapping.json` |
| 3.4 | Визуализация: 2D/3D карта сцены | Использовать Tracker WebGL renderer или кастомный Canvas |
| 3.5 | RSSI heatmap по позиции | История измерений → интерполяция |
| 3.6 | Distance ↔ RSSI scatter plot | Для каждой гарнитуры: расстояние до ESP vs RSSI |
| 3.7 | Recommendation engine | "Переместите ESP E2 на +1.2м X для улучшения RSSI гарнитуры 7" |
| 3.8 | Export конфигурации | `var/config/optimal-placement-{venue}.json` |

**Data flow Signal Lab:**
```
Gateway WS 8081 ──► device.state (rssi, battery, quality)
                        │
                        ▼
Tracker API 8080 ──► marker positions (scene_x, scene_y, scene_z)
                        │
                        ▼
                Signal Lab Fusion Engine
                (match deviceId ↔ markerId)
                        │
                        ▼
                Distance calc (ESP pos ↔ headset pos)
                RSSI trend analysis
                Heatmap generation
                        │
                        ▼
                UI: 3D scene + metrics + recommendations
```

**Примечание:** Для определения позиции ESP модулей — нужно прикрепить ArUco маркеры к ESP корпусам. Tracker будет видеть их как обычные объекты. Signal Lab получает `marker_id` ESP и `marker_id` гарнитуры (если на гарнитуре тоже маркер; иначе — привязка по wearer/актеру).

---

### Фаза 4 — Hardware Validation (3–5 дней)

**Git:** branch `feat/phase-4-hardware-validation` от `concert/v1`  
**Test Plan:** [Phase 4 Entry/Exit](../ops/CONCERT_TEST_PLAN.md#phase-4--hardware-validation)

| # | Задача | Критерий |
|---|--------|----------|
| 4.1 | 12-device mock gate | `lsl-mock-generator.py --n-devices 12` + `d0-dsp-engine-gate.ps1` проходит |
| 4.2 | 4×ESP × 3 headsets soak | ≥60 мин без disconnect, rate ≥200 Hz per device |
| 4.3 | Tracker + Neiry E2E | Particles реагируют на EEG, quality отображается на маркерах |
| 4.4 | Signal Lab dry-run | RSSI heatmap построен, recommendation выдан |
| 4.5 | TD rehearsal ≥60 min | `td.frame.v1` только канон, без legacy OSC fallback |

---

### Фаза 5 — Production Hardening (2–3 дня)

**Git:** branch `feat/phase-5-production` от `concert/v1`  
**Test Plan:** [Phase 5 Entry/Exit](../ops/CONCERT_TEST_PLAN.md#phase-5--production-hardening)

| # | Задача | Детали |
|---|--------|--------|
| 5.1 | Preflight скрипт | `scripts/preflight-concert.ps1`: fleet health + DSP 12 inlet + Tracker cameras + Signal Lab mapping valid |
| 5.2 | Auto-recovery | Fleet health polling → auto-reboot модуль при `silenceMs > 5000` |
| 5.3 | TD contract lock | Удалить legacy OSC dual-path, оставить только `td.frame.v1` |
| 5.4 | Operator runbook | `docs/ops/concert-operator-runbook.md` |
| 5.5 | Backup plan | `docs/ops/concert-fallback-procedures.md` — что делать если 1/4/12 гарнитур падает |

---

## Зависимости между фазами

```
Фаза 0 (Foundation)
    │
    ├────► Фаза 1 (Gateway → Tracker) ─────┐
    │                                       │
    ├────► Фаза 2 (Compact Dashboard) ◄────┤ (shared Gateway WS)
    │                                       │
    └────► Фаза 3 (Signal Lab) ◄───────────┘ (needs Tracker positions)
                │
                ▼
            Фаза 4 (Hardware Validation)
                │
                ▼
            Фаза 5 (Production)
```

**Параллельность:** Фазы 1, 2, 3 могут идти параллельно после Фазы 0. Фаза 4 блокирует Фазу 5.

---

## Phase Completion Checklist (каждая фаза)

Перед merge фазы в `concert/v1`:

```markdown
- [ ] Все задачи фазы выполнены
- [ ] Feature branch: `feat/phase-N-...` rebased на актуальный `concert/v1`
- [ ] PR создан с заполненным template
- [ ] Code review approved (не автор)
- [ ] L0: `audit.ps1 -StaticOnly` → 0 blocker, 0 major
- [ ] L3: `audit.ps1` (live) → services up, smoke OK
- [ ] L4: Phase gate script проходит (если применимо)
- [ ] Regression: предыдущие фазы не сломаны
- [ ] Документация обновлена (API, runbook, arch)
- [ ] Retro заполнен: `var/audit/retro-phase-N-<iso>.md`
- [ ] Tag создан: `git tag -a concert/phase-N/v1.0.0 -m "..."`
- [ ] Go/No-Go decision: Go
```

## Tagging & Retro per Phase

| Phase | Tag | Retro Artifact |
|-------|-----|----------------|
| 0 | `concert/phase-0/v1.0.0` | `var/audit/retro-phase-0-<iso>.md` |
| 1 | `concert/phase-1/v1.0.0` | `var/audit/retro-phase-1-<iso>.md` |
| 2 | `concert/phase-2/v1.0.0` | `var/audit/retro-phase-2-<iso>.md` |
| 3 | `concert/phase-3/v1.0.0` | `var/audit/retro-phase-3-<iso>.md` |
| 4 | `concert/phase-4/v1.0.0` | `var/audit/retro-phase-4-<iso>.md` |
| 5 | `concert/phase-5/v1.0.0` | `var/audit/retro-phase-5-<iso>.md` |
| Concert Ready | `track/monorepo/v4.0.0` или `concert/ready/v1.0.0` | финальный отчёт |

---

## Definition of Done (Concert Ready)

1. **Один скрипт:** `neiry.ps1 start` поднимает всё, `status` показывает зелёное состояние, `stop` гасит gracefully.
2. **Один дашборд:** 12 слотов на экране, без прокрутки, все статусы видны.
3. **Один 3D-визуализатор:** TheaterTracker показывает маркеры + EEG-реактивные частицы + quality overlay.
4. **Один preflight:** `preflight-concert.ps1` проходит за <5 минут.
5. **60-минутный soak:** 12 гарнитур, 4 ESP, Tracker, Dashboard — стабильно ≥60 минут.
6. **Fallback documented:** Оператор знает, что делать при отказе 1/4/12 гарнитур.
7. **All phases tagged:** `concert/phase-0/v1.0.0` through `concert/phase-5/v1.0.0`
8. **All retrospectives complete:** `var/audit/retro-phase-N-*.md` for N=0..5

---

## Следующий шаг

Ждём от пользователя:
- **Список виджетов** для компактного дашборда (Фаза 2)
- **Приоритет фаз** — что важнее: CLI оркестратор, дашборд, или Signal Lab?
