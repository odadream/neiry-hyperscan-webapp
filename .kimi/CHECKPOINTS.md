# Checkpoint Journal

Format: Date | Status | Criteria | Evidence

---

## CP-0: Monorepo Restructure

**Date:** 2026-04-21
**Status:** ✅ PASS

### Criteria
- [x] `packages/neiry-ble-core` компилируется (`tsc` → `dist/`)
- [x] `apps/cli` запускается (`--diagnose`, `--sdk-compare`, `--test-single`)
- [x] `apps/dashboard` собирается (`npm run build` → `dist/`)
- [x] 2 устройства одновременно: scan → connect → stream → CSV

### Evidence

#### 1. Core package build
```
cd packages/neiry-ble-core
npx tsc --noEmit  # OK
npx tsc           # dist/ created: 10 files
```

#### 2. CLI --diagnose
```
npx tsx src/index.ts --diagnose
✅ Node.js Version: v22.17.0
✅ Platform: win32
✅ Bluetooth Adapters: 1 adapter(s)
✅ webbluetooth: v3.x
✅ Typical BLE Limit: 7 simultaneous connections
```

#### 3. CLI --sdk-compare
```
npx tsx src/index.ts --sdk-compare
✅ Headband (c0:33:3e:e4:e5:1c) — MATCHES SDK profile 822058
```

#### 4. CLI --test-single
```
npx tsx src/index.ts --test-single
✅ Connected, Battery = 92%
✅ Validation: 3/3 chars OK
✅ EEG streaming started (10 sec)
✅ Disconnected cleanly
```

#### 5. CLI --auto (2 devices)
```
npx tsx src/index.ts --auto --max-devices 2 --duration 30
Discovered: 2, Connected: 2, Streaming: 2, Failed: 0
🟢 All devices connected successfully
```

**CSV output:**
- Device 1 (fc:e3:27:df:34:61): 1840 rows
- Device 2 (c0:33:3e:e4:e5:1c): 1976 rows
- Sample rate: ~250 Hz (4 channels × ~60 samples/sec per channel)

#### 6. Dashboard build
```
cd apps/dashboard
npm run build
✓ built in 6.83s
dist/assets/...  # 8 JS chunks + index.html
```

### Issues Found
- None. All systems operational.

### Next Action
Proceed to Phase 1: Python Gateway (bleak + pylsl)

---

## CP-1: Gateway 4 Devices

**Date:** TBD
**Status:** ⏳ PENDING

### Criteria
- [ ] Python gateway сканирует BLE устройства (bleak)
- [ ] Подключает 4 устройства одновременно
- [ ] Стабильный LSL stream 30+ мин
- [ ] WebSocket telemetry работает
- [ ] CSV/EDF export работает

### Evidence
TBD

---

## CP-2: Scale to 12 Devices

**Date:** TBD
**Status:** ⏳ PENDING

### Criteria
- [ ] 12 устройств одновременно
- [ ] Распределение по BT-радио (dongles)
- [ ] Все потоки в едином LSL
- [ ] Dashboard показывает 12 панелей

### Evidence
TBD

---

## CP-3: Hot Failover

**Date:** TBD
**Status:** ⏳ PENDING

### Criteria
- [ ] Disconnect → reconnect < 3s
- [ ] Gateway restart < 10s
- [ ] Zero data loss в LSL buffer
- [ ] Alert system работает

### Evidence
TBD

---

## CP-4: Dashboard v1

**Date:** TBD
**Status:** ⏳ PENDING

### Criteria
- [ ] 12 панелей устройств
- [ ] Real-time update < 100ms
- [ ] EEG charts per device
- [ ] Alert log
- [ ] Show control (start/stop/pause)

### Evidence
TBD

---

## CP-5: LSL → Media Integration

**Date:** TBD
**Status:** ⏳ PENDING

### Criteria
- [ ] TouchDesigner читает LSL
- [ ] Реакция на alpha power
- [ ] Latency < 50ms
- [ ] Pre-built mappings работают

### Evidence
TBD

---

## CP-6: Full Show Rehearsal

**Date:** TBD
**Status:** ⏳ PENDING

### Criteria
- [ ] 12 устройств, 60м²
- [ ] RF noise environment
- [ ] Полный прогон без критических сбоев
- [ ] Все fallback сработали

### Evidence
TBD
