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
cd apps/cli
npx tsx src/core/index.ts --diagnose
✅ Node.js Version: v22.17.0
✅ Platform: win32
✅ Bluetooth Adapters: 1 adapter(s)
✅ webbluetooth: v3.x
✅ Typical BLE Limit: 7 simultaneous connections
```

#### 3. CLI --sdk-compare
```
npx tsx src/core/index.ts --sdk-compare
✅ Headband (c0:33:3e:e4:e5:1c) — MATCHES SDK profile 822058
```

#### 4. CLI --test-single
```
npx tsx src/core/index.ts --test-single
✅ Connected, Battery = 92%
✅ Validation: 3/3 chars OK
✅ EEG streaming started (10 sec)
✅ Disconnected cleanly
```

#### 5. CLI --auto (2 devices)
```
npx tsx src/core/index.ts --auto --max-devices 2 --duration 30
Discovered: 2, Connected: 2, Streaming: 2, Failed: 0
🟢 All devices connected successfully
```

**CSV output:**
- Device 1 (fc:e3:27:df:34:61): 1840 rows
- Device 2 (c0:33:3e:e4:e5:1c): 1976 rows
- Sample rate: ~250 Hz

#### 6. Dashboard build
```
cd apps/dashboard
npm run build
✓ built in 6.83s
dist/assets/...  # 8 JS chunks + index.html
```

### Issues Found
- None. All systems operational.

---

## CP-1: Protocol Decode Complete

**Date:** 2026-04-23
**Status:** ✅ PASS

### Criteria
- [x] EEG packet format: 108 bytes, 8 frames, 4 ch, little-endian
- [x] MEMS packet format: 100 bytes, 8 samples, accel+gyro
- [x] Resistance format: 4× float32 LE
- [x] Startup sequence documented and working
- [x] All 4 devices validate with protocol

### Evidence
```
# Parser test (packages/neiry-ble-core/src/parser.ts)
parseEEGData() → EEGPoint[] with all 8 frames
Counter: uint32 LE >> 3
Channels: O1, T3, T4, O2 (in that order)
Scaling: µV = raw × (2.4 / 8388607) × (1e6 / 6)
```

---

## CP-2: 3-Device Stress Test

**Date:** 2026-04-23
**Status:** 🟡 PARTIAL

### Criteria
- [x] 3 devices connect simultaneously
- [x] All stream EEG for >5 minutes
- [ ] Stable 20 minutes without reconnects
- [ ] All devices >80% uptime

### Evidence
| Device | Uptime | Reconnects | Notes |
|--------|--------|------------|-------|
| 822058 | 91% | 5x | Sync reconnects with 820976 |
| 822204 | 33% | — | Died at 7 min (4% battery) |
| 820976 | 91% | 5x | Sync reconnects with 822058 |

**Key finding:** Reconnects synchronous (~23s interval) → Windows BLE stack or watchdog issue, not device failure.

**Action:** Increased `watchdogTimeout` from 10s to 60s in `config.ts`.

---

## CP-3: Audit Fixes Applied

**Date:** 2026-04-24
**Status:** ✅ PASS

### Criteria
- [x] All OSC on port 7002
- [x] Bridge listens on 0.0.0.0
- [x] Device mapping fixed (explicit DEVICE_MAP)
- [x] Demo data doesn't overwrite WS data
- [x] LSL retry with backoff

### Evidence
```bash
# Port check
python apps/cli/src/legacy/lsl-bandpower-osc.py --osc-port 7002
python apps/cli/src/legacy/lsl-intersync-osc.py --osc-port 7002
python apps/visualizer/src/osc-bridge.py --osc-port 7002 --ws-port 8080

# All connect to same port
```

---

## CP-4: Documentation Sync

**Date:** 2026-04-25
**Status:** ✅ PASS

### Criteria
- [x] All docs reflect `apps/cli/src/{core,tools,legacy}/` structure
- [x] Device registry has all 4 devices
- [x] Protocol docs reference `packages/neiry-ble-core/`
- [x] Legacy scripts marked as deprecated
- [x] `.kimi/` files under size budget (<2000 lines total)

### Evidence
| File | Lines | Status |
|------|-------|--------|
| AGENTS.md | ~400 | ✅ Core context |
| CONTEXT.md | ~150 | ✅ Quick ref |
| DECISIONS.md | ~100 | ✅ ADRs |
| PLAN.md | ~60 | ✅ Roadmap |
| DEVICES.db.md | ~100 | ✅ 4 devices + router + opi |
| HISTORY.log.md | ~50 | ✅ Events |
| CHECKPOINTS.md | ~180 | ✅ Validation |
| INDEX.md | ~50 | ✅ Navigation |
| **Total** | **~1090** | **✅ Under budget** |

---

## Pending Checkpoints

| ID | Name | Blocker |
|----|------|---------|
| CP-5 | Gateway 4 Devices | Python gateway not started |
| CP-6 | Scale to 12 Devices | Need more BT adapters |
| CP-7 | Hot Failover (<3s reconnect) | Need test framework |
| CP-8 | Dashboard v1 | Frontend not prioritized |
| CP-9 | LSL → Media Integration | TD setup pending |
| CP-10 | Full Show Rehearsal | All above + venue |

---

*Updated: 2026-04-25*
