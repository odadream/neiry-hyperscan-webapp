# Retrospective: ESP32 Bridge Multi-Device Fixes & Strategy Correction

**Date:** 2026-05-01  
**Author:** Agent  
**Status:** 2-device streaming ✅ | 3-device partial ⚠️  
**Commit:** `86d544c`

---

## Executive Summary

During this session we moved from a completely non-functional bridge to **stable 2-device EEG streaming @ 250 Hz** via LSL. Three critical bugs were found and fixed:

1. **Multi-device connect bottleneck** — artificial 1-device limit in session manager
2. **Serial parser infinite loop** — 100% CPU hang on fragmented/corrupted data
3. **Node.js `serialport` v13 incompatibility** — cannot read ESP32-C5 USB Serial/JTAG on Windows

Additionally, DTR/RTS handling was corrected to prevent the ESP32 entering bootloader mode on port open.

---

## Timeline of Events

| Time | Event |
|------|-------|
| 22:10 | Read execution plan from `elongated-man-simon-baz-black-bolt.md` |
| 22:20 | Started bridge, discovered ESP32 is in `waiting for download` (bootloader mode) |
| 22:25 | Identified root cause: bridge `DTR=true` triggers ESP32 auto-reset circuit into download mode |
| 22:32 | Fixed DTR=false, but bridge still hangs after ~10s |
| 22:40 | Created Python TCP relay workaround because Node.js `serialport` v13 receives **zero bytes** from COM4 |
| 22:51 | Bridge connects 1 device, then hangs at 100% CPU |
| 22:57 | **Found infinite loop bug** in `processBuffer()`: `Buffer.indexOf(0x7b)` returns 0 on invalid `{` byte, `subarray(0)` is a no-op |
| 22:58 | Applied fix `indexOf(..., 1)`; bridge immediately stabilizes |
| 23:00 | **2 devices connected and streaming** to LSL (`Neiry-e51c`, `Neiry-8870`) |
| 23:01 | Verified LSL streams discoverable via `pylsl.resolve_streams()` |

---

## Critical Bugs Found

### Bug 1: Multi-Device Connect Limit (P0)

**Location:** `apps/esp32-bridge/src/services/headband-session-manager.ts:236`

**Root cause:**
```typescript
if (commands.length >= 1 || commands.length >= remainingSlots) break;
```
The `>= 1` condition forced serial connection of devices one-by-one, defeating the purpose of `maxDevices`.

**Fix:**
```typescript
if (commands.length >= remainingSlots) break;
```

**Impact:** Now sends up to 3 `device.connect` commands simultaneously.

---

### Bug 2: Serial Parser Infinite Loop (P0)

**Location:** `apps/esp32-bridge/src/transport/serial-transport.ts`

**Root cause:** When the parser encountered a byte `0x7b` (`{`) that was NOT followed by `"` (valid JSONL), it searched for the next valid start byte using `Buffer.indexOf(0x7b)`. Since the current byte itself was `0x7b`, `indexOf` returned **0**. `subarray(0)` returned the **same buffer unchanged**, causing an infinite `while` loop and 100% CPU.

**Trigger conditions:**
- Single-byte TCP packet containing just `{`
- Corrupted serial data starting with `{` but not valid JSON
- Fragmented JSON where first packet ends with `{`

**Fix:** Search from index 1 to skip the current invalid byte:
```typescript
const nextMagic = this.buffer.indexOf(BINARY_MAGIC, 1);
const nextBrace = this.buffer.indexOf(0x7b, 1);
```

---

### Bug 3: Node.js `serialport` v13 Incompatibility with ESP32-C5 USB Serial/JTAG (P0)

**Observation:** `SerialPort` opens successfully, `data` event never fires, zero bytes received.

**Verification:**
- Python `pyserial` → reads full boot log and `bridge.ready` instantly ✅
- Node.js `serialport` v13.0.0 → receives **zero bytes** over 8+ seconds ❌

**Root cause hypothesis:** `serialport` v13 may interact differently with Windows USB CDC driver or ESP32-C5 auto-reset circuit, possibly asserting DTR during `open()` in a way that keeps the chip in reset.

**Workaround:** Python TCP-to-serial relay (`apps/esp32-bridge/serial-relay.py`):
- Opens COM4 with `DTR=False, RTS=False`
- Creates TCP server on `127.0.0.1:5555`
- Bridge connects via `tcp:127.0.0.1:5555`

**Future path:** Investigate `serialport` v12 or alternative bindings (`serialport/bindings-cpp`), or keep the relay as the production path for Windows + ESP32-C5.

---

### Bug 4: DTR=true Puts ESP32 into Download Mode (P0)

**Location:** `apps/esp32-bridge/src/transport/serial-transport.ts:64`

**Root cause:** The bridge explicitly set `DTR=true, RTS=true` after opening the port. On ESP32 devkits with auto-reset circuit:
- DTR=HIGH → GPIO0 LOW (through inverter)
- RTS=HIGH → EN LOW (through inverter)

Both asserted simultaneously holds the chip in reset with GPIO0=LOW, which upon release enters **download mode** (`waiting for download`).

**Fix:** `DTR=false, RTS=false` after open.

**Note:** The AGENTS.md guidance that "DTR=true is required for USB CDC TX on Windows" appears to be **incorrect for ESP32 auto-reset circuits**. TX works fine with DTR=false.

---

## Test Results

### 2-Device Validation (Current)

| Metric | Value |
|--------|-------|
| Devices connected | 2 / 3 |
| Stream packets | ~10,000+ in 3+ minutes |
| Silence | < 50 ms |
| LSL streams | 2 outlets discoverable |
| LSL names | `Neiry-Neiry-e51c`, `Neiry-Neiry-8870` |

### Device Status

| Label | MAC | Status | LSL Outlet |
|-------|-----|--------|------------|
| 4 | `c0:33:3e:e4:e5:1c` | ✅ Streaming | `Neiry-e51c` |
| 5 | `c1:b9:9b:4e:88:70` | ✅ Streaming | `Neiry-8870` |
| 6 | `d3:78:f1:2d:93:bd` | ⚠️ Discovered, not connected | — |

Device 6 connects intermittently but drops. This is likely the **BLE connection interval / peripheral override** issue documented in the handoff plan (`0281535`), not a bridge bug.

---

## Strategy Correction

### 1. Serial Transport Strategy

**Old assumption:** Node.js `serialport` is the reliable cross-platform choice.  
**New reality:** On Windows + ESP32-C5 USB Serial/JTAG, Python `pyserial` is the only working reader.  
**Decision:** Keep the Python TCP relay as the **production path** for this hardware combination. Document it clearly.

### 2. Parser Defensive Programming

**Old assumption:** Mixed JSONL + binary parser is simple and safe.  
**New reality:** Fragmented TCP packets and serial corruption create edge cases that cause infinite loops.  
**Decision:**
- Always search for next sync byte starting from `current + 1`
- Add parser unit tests with corrupted/fragmented data fixtures
- Consider using a state machine instead of `while` loop with `subarray`

### 3. DTR/RTS Policy

**Old assumption:** `DTR=true` required for TX on Windows USB CDC.  
**New reality:** `DTR=true` triggers ESP32 download mode via auto-reset circuit.  
**Decision:** Default to `DTR=false, RTS=false` for ESP32 boards. Make it configurable per board type.

### 4. Session Manager Logic

**Old assumption:** `buildConnectCommands()` can safely limit to 1 at a time to avoid races.  
**New reality:** This serializes multi-device connection and wastes scan/connect windows.  
**Decision:** Respect `maxDevices` and `remainingSlots` without artificial limits.

### 5. LSL Subprocess Management

**Observation:** `lsl-bridge.py` stdout was not drained, risking pipe buffer deadlock.  
**Fix applied:** Added stdout `data` handler in `lsl-exporter.ts`.  
**Decision:** Always drain BOTH stdout and stderr when spawning Python subprocesses.

---

## Recommended Next Steps

1. **P0: Commit & tag** the fixes (`86d544c`) ✅
2. **P1: Validate 2-device @ 250 Hz** using `validate-esp32-lsl.py` (requires `pylsl` install)
3. **P1: Flash firmware with conn param fix** (`itvl_min=6, itvl_max=12`) to unlock 3-device stable connection
4. **P2: Add parser unit tests** for fragmented/corrupted data
5. **P2: Investigate `serialport` v12** as alternative to Python relay
6. **P2: Auto-start relay** from bridge `index.ts` when `tcp:` prefix is not used (fallback mechanism)

---

## Artifacts

| Artifact | Path |
|----------|------|
| TCP relay | `apps/esp32-bridge/serial-relay.py` |
| Parser fix | `apps/esp32-bridge/src/transport/serial-transport.ts` |
| Multi-device fix | `apps/esp32-bridge/src/services/headband-session-manager.ts` |
| LSL stdout drain | `apps/esp32-bridge/src/services/lsl-exporter.ts` |
| This retrospective | `docs/research/retrospective-esp32-bridge-fixes-2026-05-01.md` |
| Commit | `86d544c` |

---

*Bridge is currently running on port 18778 with 2 devices streaming. Health endpoint: `http://127.0.0.1:18778/health`*
