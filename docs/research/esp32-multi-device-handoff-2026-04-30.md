# ESP32 Multi-Device Handoff — 2026-04-30

**Status:** P0.1 complete, P0.2 in progress  
**Scope:** ESP32-C5 firmware (`apps/esp32-firmware`) + TypeScript bridge (`apps/esp32-bridge`)  
**Goal:** Close P0 optimizations from audit, validate 2-device stability, prepare binary protocol branch.

---

## What Changed Since Audit (2026-04-29)

| Audit Item | Status | Evidence |
|------------|--------|----------|
| **P0.1 Per-device state struct** | ✅ **DONE** | `app_main.c` already uses `device_session_t sessions[MAX_DEVICES]` with `alloc_session` / `find_session_by_conn` / `free_session`. |
| **P0.2 Remove `fflush(stdout)`** | 🔄 **IN PROGRESS** | `emit_serial_json` still calls `fflush(stdout)` on every JSONL line. Fix: remove fflush + `setvbuf(stdout, NULL, _IOLBF, 0)` in `app_main`. |
| **P1.4 Batch LSL push** | ✅ **DONE** | Bridge `index.ts` aggregates 8 frames into a batch and calls `lslExporter.pushBatch()`. |
| **P1.3 Binary protocol** | 🔄 **IN PROGRESS** | Mixed-mode parser implemented in bridge. Firmware emits `0xAA` framed binary (112 bytes). Auto-enabled after `bridge.ready`. |

### Firmware State (app_main.c)

- `MAX_DEVICES = 3` — hard ceiling from NimBLE config.
- `device_session_t` tracks per-device: MAC, conn_handle, handles, stream state, encryption, reconnect logic.
- Deferred connect queue works across multiple targets.
- Security initiate, MTU exchange, and CCCD enable are all per-session.
- **P0.2 applied:** `fflush(stdout)` removed; `setvbuf(stdout, NULL, _IOLBF, 0)` added.
- **P1.3 applied:** `emit_stream_packet_binary()` sends 112-byte framed binary via `write(STDOUT_FILENO, ...)`. JSONL kept for diagnostics/events. Command `config.binary` toggles mode.

### Bridge State (apps/esp32-bridge)

- `HeadbandSessionManager` supports N devices via `Map`/`Set` collections.
- `LSLExporter.pushBatch()` sends 8-frame chunks to Python bridge in one IPC write.
- **P1.3 applied:** `SerialTransport` uses mixed-mode parser (JSONL + binary). `0xAA` magic → 112-byte binary packet; `{` → JSONL line. Checksum validated. MAC restored from 6-byte payload.
- **P2.6 applied:** `highWaterMark: 256 * 1024` in `SerialPort` constructor.

---

## Immediate Next Steps

### 1. Flash and validate P0.2 + P1.3

```powershell
# Build firmware
cd apps/esp32-firmware
idf.py build
idf.py -p COM4 flash

# Start bridge (auto-enables binary mode after bridge.ready)
cd apps/esp32-bridge
npm run build
$env:ESP32_TARGET_MACS="c0:33:3e:e4:e5:1c,fc:e3:27:df:34:61"
node dist/index.js

# Record LSL
python apps/cli/src/tools/validation/lsl-eeg-recorder.py --name "Neiry-*" --duration 60 --out multi_2dev.csv
python apps/cli/src/tools/validation/compare-eeg-csv.py multi_2dev.csv --stats-only
```

**Acceptance gates for 2-device:**
- Sample rate: 250 ± 5 Hz per device
- Packet loss: 0%
- Max gap: < 200 ms
- Correlation vs CLI (same device): r > 0.95

### 2. If validation passes — extend to 3-device

```powershell
$env:ESP32_MAX_DEVICES=3
$env:ESP32_TARGET_MACS="c0:33:3e:e4:e5:1c,fc:e3:27:df:34:61,c1:ce:e2:e5:3b:a8"
node dist/index.js
```

**Acceptance gates for 3-device:**
- Sample rate: 250 ± 5 Hz per device
- Packet loss: 0%
- Max gap: < 300 ms (before binary protocol), < 100 ms (after)

---

## Risks

| Risk | Mitigation |
|------|------------|
| Removing fflush causes line concatenation on Windows USB CDC | `setvbuf` to line-buffered + `\n` delimiter preserves atomic lines. Binary uses `write()` bypassing stdio buffer. |
| Binary parser desync on bridge | 0xAA magic + checksum; on mismatch, skip garbage and resync to next 0xAA or `{`. |
| `write()` vs `vprintf()` interleaving under mutex | Both operations take `serial_log_mutex` in firmware. |

---

*Handoff updated. Code complete for P0.2 + P1.3. Next: flash, validate 2-device, then 3-device.*
