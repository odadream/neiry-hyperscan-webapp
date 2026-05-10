# Test Plan — Concert Roadmap (per Phase)

> Каждая фаза Roadmap имеет **Entry Criteria** (что нужно до старта), **Test Levels** (что тестируем), **Exit Criteria** (definition of done), и **Gate Script** (автоматическая проверка).

---

## Общие правила для всех фаз

### Test Levels

| Level | Что тестируем | Кто запускает | Частота |
|-------|--------------|---------------|---------|
| **L0 — Static** | TS compilation, ESLint, Python syntax, audit | CI / агент | Каждый commit |
| **L1 — Unit** | Функции, классы, edge cases | Разработчик | Каждый PR |
| **L2 — Integration** | Module ↔ module (Gateway↔DSP, Bridge↔ESP) | Разработчик | Каждый PR |
| **L3 — Smoke** | Headless stack (mock LSL, no hardware) | `audit.ps1` | Каждый PR |
| **L4 — Live Gate** | Полный стек с железом (ESP, headsets) | Инженер зала | После фазы |
| **L5 — Soak** | Длительная нагрузка (≥60 min) | Инженер зала | Перед концертом |

### Definition of Done (общий)

- [ ] L0: `audit.ps1 -StaticOnly` → 0 blocker, 0 major
- [ ] L1: Все новые функции покрыты unit тестами (если применимо)
- [ ] L2: Integration test проходит локально
- [ ] L3: `audit.ps1` (live) → services up, smoke OK
- [ ] Документация обновлена (если меняли API, протоколы, runbook)
- [ ] PR review approved
- [ ] Commit messages follow conventional commits

---

## Phase 0 — Foundation

### Entry Criteria
- Ветка `concert/v1` создана от `master`
- Все dirty files либо закоммичены, либо застэшены

### Test Levels

#### L0 — Static
```powershell
# Run before every commit in Phase 0
pwsh -NoProfile -File .\scripts\audit.ps1 -StaticOnly
# Expected: 0 blocker, 0 major
```

#### L1 — Unit: CLI Orchestrator
```powershell
# Test neiry.ps1 help and argument parsing
pwsh -NoProfile -File .\scripts\neiry.ps1 -Help
# Expected: shows usage, exits 0

# Test status with no running services
pwsh -NoProfile -File .\scripts\neiry.ps1 status
# Expected: all services show [OFF] or [MISSING]
```

#### L2 — Integration: Start → Status → Stop
```powershell
# Full cycle test (mock/headless where possible)
pwsh -NoProfile -File .\scripts\neiry.ps1 start -NoEsp -NoCycle
# wait 15 sec
pwsh -NoProfile -File .\scripts\neiry.ps1 status
# Expected: Gateway [OK], Dashboard [OK], DSP [OFF]
pwsh -NoProfile -File .\scripts\neiry.ps1 stop
# Expected: all processes terminated, ports freed
```

#### L3 — Smoke: Audit with new orchestrator
```powershell
pwsh -NoProfile -File .\scripts\audit.ps1
# Expected: services module passes, 0 blocker, only PSLint major (if not fixed)
```

### Exit Criteria (Phase 0 Done)
- [ ] `neiry.ps1` реализован: `start`, `stop`, `restart`, `status`
- [ ] `status` показывает: Gateway, Dashboard, DSP, ESP Fleet (N модулей), 12 гарнитур, OSC
- [ ] `audit.ps1 -StaticOnly` → 0 blocker, 0 major
- [ ] `audit.ps1` (live) → проходит
- [ ] 0 dirty files, 0 untracked
- [ ] `concert/v1` создана и актуальна

### Gate Script
```powershell
# scripts/gates/phase-0-gate.ps1
pwsh -NoProfile -File .\scripts\audit.ps1 -StaticOnly
if ($LASTEXITCODE -ne 0) { exit 1 }

pwsh -NoProfile -File .\scripts\neiry.ps1 status
# Parse output: ensure all sections present
```

---

## Phase 1 — Gateway → Tracker RSSI/Quality Extension

### Entry Criteria
- Phase 0 gate пройден
- Ветка `feat/phase-1-tracker-rssi` от `concert/v1`

### Test Levels

#### L1 — Unit: FrameAssembler DeviceStatus
```typescript
// apps/gateway/tests/frame-assembler-rssi.test.ts (new)
// Test: noteStatus with rssi/quality/packetLoss → appears in statusDelta
// Test: statusDelta omits unchanged fields
// Test: buildFullSnapshot includes all status fields
```

#### L2 — Integration: Gateway → Tracker WS
```powershell
# 1. Start Gateway with frame mode
$env:GATEWAY_V2_FRAME_MODE="true"; $env:GATEWAY_FRAME_RATE_HZ="30"
# 2. Connect Tracker web dashboard
# 3. Inject mock device status via OSC or WS
# 4. Verify Tracker receives rssi/quality in statusDelta
```

#### L3 — Smoke: Frame v1 with extended fields
```powershell
# Start headless stack
pwsh -NoProfile -File .\scripts\audit.ps1
# Verify: Gateway smoke checks that td.frame.v1.statusDelta contains rssi field
```

#### L4 — Live Gate: Real headsets + Tracker
```powershell
# 1. Connect 1–3 real headsets via ESP
# 2. Start Tracker
# 3. Open Tracker web dashboard
# 4. Verify: marker color changes based on RSSI/quality
# 5. Move headset (change distance to ESP)
# 6. Verify: RSSI value updates in real-time
```

### Exit Criteria (Phase 1 Done)
- [ ] `td.frame.v1.statusDelta` содержит `rssi`, `quality`, `packetLossPercent`
- [ ] Tracker web dashboard визуализирует quality (green/yellow/red) per marker
- [ ] Tracker показывает RSSI numeric value
- [ ] Нет regression: frame rate ≥25 Hz, audit проходит
- [ ] Документация `gateway-websocket-api.md` обновлена

### Gate Script
```powershell
# scripts/gates/phase-1-gate.ps1
# Start mock stack
pwsh -NoProfile -File .\scripts\audit.ps1
# Verify: td.frame.v1 schema includes rssi/quality/packetLoss in statusDelta
# Verify: Tracker /api/objects does not crash with new fields
```

---

## Phase 2 — Compact Dashboard

### Entry Criteria
- Phase 1 gate пройден
- Список виджетов от пользователя получен и согласован

### Test Levels

#### L0 — Static
```powershell
pwsh -NoProfile -File .\scripts\audit.ps1 -StaticOnly
# Expected: 0 blocker, 0 major, dashboard lint clean
```

#### L1 — Unit: Dashboard Components
```typescript
// Component tests (if framework added) OR manual visual check
// - 12-slot grid renders without overflow on 1920×1080
// - Status bar shows correct system state
// - Fleet panel shows 4 modules × 3 slots
```

#### L2 — Integration: Dashboard ↔ Gateway WS
```powershell
# 1. Start Gateway
# 2. Open Dashboard
# 3. Verify: all 12 slots visible without scroll
# 4. Verify: WebSocket connects, data flows
# 5. Verify: commands (Connect All, Start All) reach Gateway
```

#### L3 — Smoke: Dashboard in audit
```powershell
pwsh -NoProfile -File .\scripts\audit.ps1
# Verify: Vite preview starts, WS probes pass, no console errors
```

#### L4 — Live Gate: Operator usability
```powershell
# 1. Start full stack with ESP + headsets
# 2. Operator sits at 1920×1080 monitor
# 3. Check: all 12 headsets visible without scroll
# 4. Check: critical actions reachable within 2 clicks
# 5. Check: readable at 2 meters distance (font size)
```

### Exit Criteria (Phase 2 Done)
- [ ] Dashboard fits 1920×1080 без прокрутки
- [ ] 12 слотов видны одновременно
- [ ] Нет боковых панелей (или collapsible)
- [ ] Top status bar: system health, FPS, degradation, clock
- [ ] Bottom command bar: Connect All, Start All, Stop All, Emergency Stop
- [ ] Responsive: работает на 1366×768 (минимум) и 4K
- [ ] Audit проходит, нет regression

### Gate Script
```powershell
# scripts/gates/phase-2-gate.ps1
# Visual regression: screenshot dashboard at 1920×1080
# Compare against baseline (manual for now)
pwsh -NoProfile -File .\scripts\audit.ps1
# Verify: WS probes pass, no layout errors in Vite build
```

---

## Phase 3 — Signal Lab (RSSI Optimization Tool)

### Entry Criteria
- Phase 2 gate пройден
- Ветка `feat/phase-3-signal-lab` от `concert/v1`

### Test Levels

#### L0 — Static
```powershell
pwsh -NoProfile -File .\scripts\audit.ps1 -StaticOnly
# Expected: 0 blocker, 0 major
# Signal Lab code included in lint/typecheck scope
```

#### L1 — Unit: Distance/RSSI Correlation
```typescript
// Test correlation engine
// Input: [{distance: 1.5, rssi: -42}, {distance: 3.0, rssi: -55}]
// Output: trend line, prediction for distance=2.0
```

#### L2 — Integration: Signal Lab ↔ Gateway + Tracker
```powershell
# 1. Start Gateway + Tracker
# 2. Start Signal Lab
# 3. Verify: Signal Lab receives device status from Gateway WS
# 4. Verify: Signal Lab receives marker positions from Tracker API
# 5. Verify: distance calculation ESP↔headset is correct
```

#### L3 — Smoke: Signal Lab without hardware
```powershell
# Use mock data
# Verify: 3D scene renders, heatmap generates, recommendations appear
```

#### L4 — Live Gate: Lab optimization session
```powershell
# 1. Place 4 ESP modules with ArUco markers
# 2. Place 3 headsets (or mock transmitters)
# 3. Open Signal Lab
# 4. Move headsets, observe RSSI changes
# 5. Verify: heatmap updates, recommendations make sense
# 6. Export optimal placement config
```

### Exit Criteria (Phase 3 Done)
- [ ] Signal Lab запускается отдельно от основного дашборда
- [ ] Читает Gateway WS + Tracker `/api/objects`
- [ ] 3D карта сцены с позициями ESP и гарнитур
- [ ] RSSI heatmap по позиции (история + интерполяция)
- [ ] Distance ↔ RSSI scatter plot per headset
- [ ] Recommendation engine (куда двинуть ESP/гарнитуру)
- [ ] Export config: `var/config/optimal-placement-{venue}.json`
- [ ] Audit проходит (если Signal Lab в scope audit)

### Gate Script
```powershell
# scripts/gates/phase-3-gate.ps1
# Start mock Gateway + Tracker
# Start Signal Lab
# Verify: page loads, 3D scene renders, mock data produces heatmap
# Verify: export produces valid JSON
```

---

## Phase 4 — Hardware Validation

### Entry Criteria
- Phases 0–3 gates пройдены
- Lab доступен с 4×ESP + 12 headsets

### Test Levels

#### L3 — Smoke: 12-device mock
```powershell
# 1. Start mock LSL generator: 12 devices
python apps/dsp-engine/tests/lsl-mock-generator.py --n-devices 12
# 2. Start DSP + Gateway
# 3. Verify: DSP sees 12 inlets
# 4. Verify: Gateway receives 12 device frames
# 5. Verify: Dashboard shows 12 slots
# 6. Verify: frame rate ≥25 Hz
pwsh -NoProfile -File .\scripts\d0-dsp-engine-gate.ps1 -Mode mock
```

#### L4 — Live Gate: 4×ESP × 3 headsets
```powershell
# 1. Flash 4 ESP modules
# 2. Pair 12 headsets
# 3. Start full stack: neiry.ps1 start -WithDsp
# 4. Verify: all 12 headsets connected
# 5. Verify: all 12 streaming
# 6. Verify: Tracker sees EEG data (particles react)
# 7. Verify: Dashboard shows 12 green slots
# 8. Verify: Signal Lab shows positions + RSSI
```

#### L5 — Soak Test
```powershell
# Continuous run for 60+ minutes
# Metrics collected every 60 seconds:
# - Frame rate (Gateway)
# - Bundle rate (DSP)
# - Per-device sample rate (ESP bridge)
# - Packet loss (ESP bridge)
# - RSSI per device
# - Tracker FPS
# - CPU / Memory (host)

# Acceptance criteria:
# - ≥10 headsets streaming continuously
# - No ESP module reboots
# - Gateway FPS ≥25 (or ≥15 under degradation)
# - Tracker FPS ≥25
# - No memory leaks (>100 MB growth = fail)
```

#### L5 — Stress Test
```powershell
# Simulate operator actions during soak:
# - Every 10 min: Connect/Disconnect one headset
# - Every 15 min: Switch DSP bipolar mode
# - Every 20 min: Pause/Resume recording
# - Verify: system recovers, no stuck states
```

### Exit Criteria (Phase 4 Done)
- [ ] 12-device mock gate проходит
- [ ] 4×ESP × 3 headsets live gate проходит
- [ ] 60-minute soak: ≥10 headsets stable, no critical failures
- [ ] Stress test: system recovers from operator actions
- [ ] Signal Lab: optimal placement config exported for this venue
- [ ] Performance baseline documented: `docs/ops/performance-baseline-{venue}.md`

### Gate Script
```powershell
# scripts/gates/phase-4-gate.ps1
# 12-device mock:
pwsh -NoProfile -File .\scripts\d0-dsp-engine-gate.ps1 -Mode mock
# Hardware (manual trigger, requires lab):
# pwsh -NoProfile -File .\scripts\gates\phase-4-hardware-gate.ps1 -DurationMinutes 60
```

---

## Phase 5 — Production Hardening

### Entry Criteria
- Phase 4 soak пройден
- Оптимальная конфигурация зафиксирована

### Test Levels

#### L0 — Static
```powershell
pwsh -NoProfile -File .\scripts\audit.ps1 -StaticOnly
# 0 blocker, 0 major
```

#### L1 — Unit: Preflight Script
```powershell
# Test preflight with mock services
pwsh -NoProfile -File .\scripts\preflight-concert.ps1 -DryRun
# Expected: shows checklist, no errors
```

#### L2 — Integration: Full system cold start
```powershell
# T+0: All hardware off
# T+1: Power on ESP modules
# T+2: Run preflight
# T+3: Start system
# T+4: Verify all green
# T+5: Run for 5 minutes
# T+6: Graceful shutdown
```

#### L3 — Smoke: Preflight in audit
```powershell
pwsh -NoProfile -File .\scripts\audit.ps1
# Verify: preflight module passes (if integrated)
```

#### L4 — Live Gate: Operator rehearsal
```powershell
# Operator (не разработчик!) выполняет:
# 1. Cold start по runbook
# 2. Preflight
# 3. 30-minute run
# 4. Emergency stop
# 5. Recovery from 1 headset drop
# 6. Graceful shutdown
# Success: operator completes without developer help
```

#### L5 — Dress Rehearsal
```powershell
# Full show simulation with actors/dancers:
# - 12 headsets on performers
# - Tracker tracking ArUco markers
# - TD + TheaterTracker visuals
# - Operator at compact dashboard
# - Duration: full show length + 30 min buffer
# - Criteria: zero hard stops, ≤3 manual interventions
```

### Exit Criteria (Phase 5 Done)
- [ ] `preflight-concert.ps1` проходит за <5 минут
- [ ] Auto-recovery: stuck ESP module reboots automatically
- [ ] Operator runbook: разработчик не нужен для запуска
- [ ] Fallback procedures: documented for 1/4/12 headset failure
- [ ] Dress rehearsal: проходит без hard stops
- [ ] Tag: `track/monorepo/v4.0.0-concert` или `concert/ready/v1.0.0`

### Gate Script
```powershell
# scripts/gates/phase-5-gate.ps1
pwsh -NoProfile -File .\scripts\audit.ps1
pwsh -NoProfile -File .\scripts\preflight-concert.ps1
# Manual: operator rehearsal checklist signed off
```

---

## Test Artifacts

### Where results live

| Artifact | Path | Жизнь |
|----------|------|-------|
| Audit reports | `var/audit/run-<iso>/` | 30 дней |
| Gate results | `var/audit/gate-phase-N-<iso>/` | До следующего gate |
| Soak logs | `var/logs/soak-<iso>.jsonl` | Постоянно |
| Performance baseline | `docs/ops/performance-baseline-{venue}.md` | Постоянно |
| Operator rehearsal sign-off | `var/audit/operator-rehearsal-<iso>.md` | Постоянно |

### Soak log schema

```jsonl
{"ts":"2026-05-20T19:00:00Z","type":"soak.sample","gateway_fps":29.8,"gateway_degraded":false,"dsp_devices":12,"dsp_streaming":12,"esp_modules":4,"esp_ok":4,"tracker_fps":29.9,"cpu_percent":15,"memory_mb":420,"rssi_min":-55,"rssi_max":-38,"rssi_avg":-45}
```

---

## Regression Testing

После каждой фазы обязательно проверить, что предыдущие фазы не сломаны:

```powershell
# Post-phase regression checklist
pwsh -NoProfile -File .\scripts\audit.ps1                    # L3
pwsh -NoProfile -File .\scripts\g-a-frame-gate.ps1           # Frame pipeline
pwsh -NoProfile -File .\scripts\g-c-health-gate.ps1          # Health
pwsh -NoProfile -File .\scripts\d0-dsp-engine-gate.ps1 -Mode mock  # DSP
```

Если любой из этих скриптов падает — **фаза не считается завершённой**.
