# Neiry Hyperscan WebApp — Agent Guide

## Project Overview

Multi-device EEG streaming pipeline for Neiry Headband Pro. Collects BLE EEG data, processes it with FFT bandpower DSP, and streams via LSL/OSC/WebSocket.

## Directory Structure

```
neiry-hyperscan-webapp/
├── apps/
│   ├── cli/                    # Main CLI application
│   │   ├── src/
│   │   │   ├── core/           # Core modules (NEVER import from tools/)
│   │   │   │   ├── index.ts          # Entry point
│   │   │   │   ├── device-manager.ts
│   │   │   │   ├── connection-orchestrator.ts
│   │   │   │   ├── connection-watchdog.ts
│   │   │   │   ├── eeg-collector.ts
│   │   │   │   ├── lsl-exporter.ts
│   │   │   │   ├── process-manager.ts
│   │   │   │   ├── logger.ts
│   │   │   │   └── ...
│   │   │   ├── tools/
│   │   │   │   ├── diagnostic/     # Signal generators, test bridges, stress tests
│   │   │   │   ├── development/    # BLE discovery, packet analyzers
│   │   │   │   ├── hotswap/        # Multi-adapter device management
│   │   │   │   └── opi-sniffer/    # OrangePi BLE capture tools
│   │   │   └── legacy/             # Deprecated scripts (DO NOT USE)
│   │   ├── package.json
│   │   └── tsconfig.json
│   ├── dashboard/              # React web dashboard
│   ├── gateway/                # Gateway service
│   └── visualizer/             # Real-time WebGL visualizer
│
├── packages/
│   └── neiry-ble-core/         # Shared BLE protocol library
│
├── scripts/                    # Automation scripts
│   ├── start-services.ps1      # Start Gateway + Dashboard + CLI
│   ├── stop-services.ps1       # Graceful shutdown
│   └── legacy/                 # Deprecated scripts (see README)
│
├── docs/                       # Documentation (ONLY here)
│   ├── architecture/           # System design docs
│   ├── protocols/              # BLE, OSC, LSL protocols
│   ├── research/               # Investigation notes
│   └── ops/                    # Runbooks and procedures
│
├── var/                        # Runtime data (gitignored)
│   ├── data/                   # EEG CSV sessions
│   ├── logs/                   # JSONL and markdown logs
│   ├── captures/               # BLE ETL captures
│   └── temp/                   # Temporary files (auto-cleaned)
│
├── AGENTS.md                   # This file
├── README.md                   # Human-facing docs
├── package.json                # Root workspace config
├── eslint.config.mjs           # ESLint v9 config
└── .prettierrc                 # Prettier config
```

## Directory Rules

### `apps/cli/src/core/` — Core Application Logic
- **What goes here**: Production modules that form the main application
- **Import rule**: Core modules import from other core modules via `./xxx.js`
- **NEVER import from**: `../tools/`, `../legacy/`
- **Entry point**: `apps/cli/src/core/index.ts`

### `apps/cli/src/tools/` — Utilities and Diagnostics
- **What goes here**: Standalone scripts, diagnostic tools, development helpers
- **Import rule**: Tools import from core via `../core/xxx.js`
- **Subdirectories**:
  - `diagnostic/` — Signal generators, test bridges, stress tests, mode explorers
  - `development/` — BLE discovery, packet analyzers, OSC splitters
  - `hotswap/` — Multi-adapter device management (OrangePi + Windows)
  - `opi-sniffer/` — OrangePi BLE capture and decode tools

### `apps/cli/src/legacy/` — Deprecated Code
- **What goes here**: Old scripts kept for reference only
- **Rule**: DO NOT import from legacy in new code
- **Current contents**: `lsl-bridge.py`, `lsl-bandpower-osc.py`, `lsl-intersync-osc.py`

### `var/` — Runtime Data (gitignored)
- **Rule**: ALL runtime output goes here, NEVER in `src/` or root
- **Subdirectories**:
  - `var/data/` — EEG CSV sessions (`session_<timestamp>/`)
  - `var/logs/` — JSONL structured logs + markdown reports
  - `var/captures/` — BLE ETL captures, sniffer dumps
  - `var/temp/` — Temporary files, auto-cleaned periodically

### `docs/` — Documentation
- **Rule**: ALL documentation goes here, scattered `.md` files are forbidden
- **Subdirectories**:
  - `architecture/` — System design, audit reports
  - `protocols/` — BLE, OSC, LSL protocol specs
  - `research/` — Investigation notes, prototypes
  - `ops/` — Runbooks, procedures, pairing guides

### `scripts/` — Automation
- **What goes here**: PowerShell, Python automation scripts
- **Rule**: Scripts are called by users or CI, not imported by application code

## Development Standards

### TypeScript
- **Strict mode enabled** (`strict: true` in tsconfig.json)
- All functions must have explicit return types
- No `any` types in new code
- Use `void` operator for intentionally unawaited Promises

### Code Quality
- **ESLint v9** with `typescript-eslint` recommended + type-aware rules
- **Prettier** with 100 char line width, single quotes
- Run before commit:
  ```bash
  cd apps/cli
  npm run lint
  npm run format:fix
  ```

### Python
- Use `pylsl` for LSL, `numpy` for DSP, `pythonosc` for OSC
- Python files in `src/` are executed by Node via `child_process.spawn`

## Critical Rules

### LSL Discovery on Windows
> **NEVER** run two liblsl-using processes from the same Python parent.
> `subprocess.Popen` creates children that share job object and conflict on multicast UDP sockets.
> Use `Start-Process -NoNewWindow` for independent process trees.

### BLE Process Management
> Only **one** CLI instance can hold BLE connections at a time.
> Use `--status` to check, `--kill-stale` to clean up, `--release` for SDK handover.

### Graceful Shutdown Protocol
1. Send `0x02 GO_IDLE` to device
2. Stop notifications
3. Disconnect GATT (`await` the Promise!)
4. Wait 3s for BLE stack cleanup
5. Release process lock

### File Output Rules
- **EEG data**: `var/data/session_<timestamp>/eeg_<device_id>.csv`
- **Logs**: `var/logs/session_<timestamp>.jsonl`
- **Temp files**: `var/temp/` (auto-cleaned)
- **NEVER write to**: root directory, `src/`, `node_modules/`

## Commands

### Unified Launcher (Recommended)
```powershell
# Start all services in separate windows (independent process trees)
.\scripts\start-services.ps1

# Start with cleanup (kill stale node, free port 8081, remove lock)
.\scripts\start-services.ps1 -KillStale

# Stop all services gracefully
.\scripts\stop-services.ps1

# Force-kill any remaining processes
.\scripts\stop-services.ps1 -Force
```

### COM port lock helper (ESP32)
Run before any flash/orchestrator session to release `COM4` from stale bridge or
orchestrator processes. Does NOT touch unrelated user software. Full protocol:
[`docs/ops/com-port-lock-protocol.md`](docs/ops/com-port-lock-protocol.md).
```powershell
pwsh -NoProfile -File .\scripts\com-port-guard.ps1 -Port COM4 -ControlPort 18777
```
Exit code `0` — port is free; `1` — held by an external holder.

### Manual Development
```bash
# Development
cd apps/cli
npx tsx src/core/index.ts --auto --max-devices 3 --duration 60

# Process management
npx tsx src/core/index.ts --status
npx tsx src/core/index.ts --kill-stale
npx tsx src/core/index.ts --release

# Diagnostics
npx tsx src/core/index.ts --diagnose
npx tsx src/core/index.ts --diagnose-device

# Testing
npx tsx src/tools/diagnostic/stress-test.ts

# Validation & Comparative Testing
python src/tools/validation/validate-esp32-lsl.py --duration 30
python src/tools/validation/sdk-eeg-recorder.py --duration 60 --out sdk.csv
python src/tools/validation/lsl-eeg-recorder.py --duration 60 --out cli.csv --name "Neiry-Headband*"
python src/tools/validation/compare-eeg-csv.py sdk.csv cli.csv --plot
.\..\..\scripts\run-comparison-test.ps1 -Duration 60

# Linting
npm run lint
npm run format:fix
```

## Dashboard v2.1 Changes

### Per-Device Commands (Dashboard → Gateway → CLI)
The dashboard can now send per-device control commands via WebSocket → Gateway IPC → running CLI process.

| Action | Dashboard | Gateway | CLI Handler |
|--------|-----------|---------|-------------|
| Connect | `send({type:'command', action:'connect', deviceId})` | `CommandExecutor.sendDeviceCommand()` | `orchestrator.connectAndValidate(device)` |
| Disconnect | `send({type:'command', action:'disconnect', deviceId})` | IPC `manager.disconnect(deviceId)` | `manager.disconnect(deviceId)` |
| Start | `send({type:'command', action:'start', deviceId})` | IPC `manager.startSignal(deviceId)` | `manager.startSignal(deviceId)` |
| Stop | `send({type:'command', action:'stop', deviceId})` | IPC `manager.stopSignal(deviceId)` | `manager.stopSignal(deviceId)` |

**IPC mechanism:** Gateway spawns CLI via `node node_modules/tsx/dist/cli.mjs src/core/index.ts --auto` with `stdio: [..., 'ipc']`. `tsx` proxies messages between Gateway and CLI.

### Feature Flags
Dashboard features are controlled via `apps/dashboard/src/lib/features.ts`:

```typescript
export const FEATURES = {
  impedanceUI: false,  // Hide impedance button/modal until pipeline emits real data
} as const;
```

### Removed / Cleaned
- `react-router-dom` dependency (was unused)
- `SystemControls.tsx` duplicate component (functionality already in Sidebar)
- `SystemStatusCard.tsx` orphaned component (functionality already in Sidebar)

## ESP32 Flash, Update & Debug Protocol

**All agents MUST follow this protocol when flashing, updating, or debugging ESP32 firmware.**

Full runbook: **`docs/ops/esp-flash-and-debug-protocol.md`**

### Golden Rules
1. **Never flash while bridge holds COM port** — always stop bridge first.
2. **Never `erase-flash` without explicit approval** — it destroys all bonding keys.
3. **Always audit bonding state BEFORE flash** — use `hotswap.py status`.
4. **If unsure → clean build** — incremental artifacts cause Heisenbugs.
5. **Smoke test every flash** — mandatory LSL validation after each flash.

### Agent Decision Tree (Flash Requests)
```
User asks to flash/update ESP
│
├─ PRE-FLASH: stop bridge, audit bonding, check COM port
├─ BUILD: determine clean vs incremental, compile
├─ FLASH: standard flash (preserve NVS/bonding)
├─ POST-FLASH: wait for bridge.ready → connect → stream → LSL validate
│   └─ FAIL? → DEBUG: monitor, bonding recovery, or firmware fix
└─ Document results
```

### Critical ESP32 Context
- **Console:** USB Serial/JTAG (`CONFIG_ESP_CONSOLE_USB_SERIAL_JTAG=y`). Bridge `serialPath` must match the USB CDC port (e.g. `COM5`).
- **DTR/RTS requirement (Windows + ESP32 auto-reset):** `DTR=true` pulls GPIO0 LOW through the devkit's auto-reset circuit, causing the ESP32 to enter **download mode** (`waiting for download`) on reset. The bridge now asserts `port.set({ dtr: false, rts: false })` immediately after open. TX works correctly with DTR=false.
- **Node.js `serialport` v13 incompatibility (Windows + ESP32-C5 USB Serial/JTAG):** `serialport` v13.0.0 successfully opens the port but receives **zero bytes**. Python `pyserial` reads the same port correctly. Production workaround: use the Python TCP relay (`apps/esp32-bridge/scripts/serial-relay.py`) and connect the bridge via `tcp:127.0.0.1:5555`.
- **Baud rate:** Bridge opens at 921600. USB Serial/JTAG ignores baud, but external UART dongles must match.
- **NVS & bonding:** Standard `idf.py flash` preserves NVS. `erase-flash` destroys it. If bonding is lost after flash, it's usually because the headband was bonded elsewhere, not because of the flash itself.
- **Serial corruption:** If JSONL lines appear concatenated/broken (e.g. `{"type":"diag.state"...{"type":"diag.tick"...}}`), this is a firmware-level `vprintf`/`fflush` race under rapid `emit_serial_json()` calls. Fix requires firmware change + reflash.
- **Bridge ready timeout:** Bridge waits 10s for `bridge.ready`, then falls back to ping. If both fail, use `idf.py monitor` to see boot log.
- **USB Serial/JTAG COM4 reset:** Opening COM4 (even with DTR=False, RTS=False) triggers `rst:0x15 (USB_UART_HPSYS)`, resetting the ESP32. This disconnects all connected headsets and may leave them in a **stuck state** (LED solid green, no data, won't reconnect).
- **Headband stuck after ESP32 reset:** If a headset was streaming when ESP32 resets, it may remain in a phantom "connected" state (LED solid green, no advertisements, no services). **Recovery:** power-cycle the headset (long press ~5s to turn off, short press ~2s to turn on). Pairing mode is NOT required if bonding keys are intact on the ESP32 side.
- **Bridge crash on serial disconnect:** Prior to 2026-05-01, `ERR_STREAM_DESTROYED` would crash the bridge when the TCP/serial connection dropped. Fixed: `send()` now checks `socket.destroyed`/`port.isOpen`, and timers catch send rejections.

## ESP32-C5 LED Indication v2.0 (2026-05-01)

The ESP32-C5 devkit has an on-board RGB LED (WS2812) controlled by the firmware. LED state is **auto-calculated every 50 ms** from live session data — no hardcoded state transitions.

### Base States (what the system is doing)

| State | Color | Pattern | Meaning |
|-------|-------|---------|---------|
| **IDLE** | Dark blue | Solid dim | No sessions, waiting for commands |
| **SCANNING** | Orange | Pulse 500 ms | Scanning for devices |
| **FOUND** | Cyan | Fast pulse 150 ms | Device found, connecting now |
| **CONNECTING** | White | Pulse 300 ms | BLE handshake in progress |
| **CONNECTED_1** | Green | Solid dim | 1 device connected, not streaming |
| **CONNECTED_2** | Green | Slow pulse 1 s | 2 devices connected, not streaming |
| **CONNECTED_3** | Green | Pulse 500 ms | 3 devices connected, not streaming |
| **STREAMING_1** | Green | Pulse 600 ms | **1 device streaming EEG** |
| **STREAMING_2** | Green | Faster pulse 400 ms | **2 devices streaming EEG** |
| **STREAMING_3** | 🌈 Rainbow | Smooth cycle 2 s | **All 3 devices streaming!** |
| **MIXED_SCAN_1** | Yellow-green | Pulse 600 ms | 1 streaming + scanning for more |
| **MIXED_SCAN_2** | Yellow-green | Pulse 400 ms | 2 streaming + scanning for more |
| **MIXED_CONN_1** | Amber | Pulse 600 ms | 1 streaming + 1 connected + scanning |
| **ERROR** | Red | Fast blink 300 ms | Error (connect/stream failed) |
| **RECOVERING** | Orange-red | Pulse 800 ms | Auto-reconnect in progress |

### Flash Events (transient overrides)

| Event | Color | Duration | Trigger |
|-------|-------|----------|---------|
| **FOUND** | White flash | 200 ms | Device discovered in scan |
| **CONNECTED** | Bright green flash | 300 ms | BLE connect successful |
| **STREAMING** | Very bright green flash | 300 ms | EEG stream started |
| **DISCONNECTED** | Red flash | 400 ms | Device disconnected |
| **ERROR** | Bright red flash | 500 ms | Connect/stream failure |
| **RECOVERY** | Orange flash | 400 ms | Auto-reconnect initiated |

### State Machine Logic

```
calculate_and_set_led_state() every 50 ms:
  connected = count sessions with conn_handle != NONE
  streaming = count sessions with stream_enabled == true

  if streaming == 3 → STREAMING_3 (rainbow)
  if streaming == 2:
      if scanning → MIXED_SCAN_2
      else → STREAMING_2
  if streaming == 1:
      if connected > 1 → MIXED_CONN_1
      else if scanning → MIXED_SCAN_1
      else → STREAMING_1
  if connected == 3 → CONNECTED_3
  if connected == 2 → CONNECTED_2
  if connected == 1 → CONNECTED_1
  if scanning && has_last_scan_addr → FOUND
  if scanning → SCANNING
  else → IDLE
```

### Multi-device Example Sequence

1. **Boot** → dark blue (IDLE)
2. **Connect command for device 4** → orange pulse (SCANNING)
3. **Found device 4** → white flash + cyan pulse (FOUND)
4. **Connected** → bright green flash + green solid (CONNECTED_1)
5. **Stream started** → bright green flash + green pulse 600 ms (STREAMING_1)
6. **Connect command for device 5** → yellow-green pulse (MIXED_SCAN_1)
   *(LED changes because scanning resumes while device 4 streams)*
7. **Found device 5** → white flash
8. **Device 5 connected + streaming** → green pulse 400 ms (STREAMING_2)
9. **Connect command for device 6** → yellow-green pulse 400 ms (MIXED_SCAN_2)
10. **All 3 streaming** → 🌈 **RAINBOW CYCLE** (STREAMING_3)

## Known Limitations

- **Abrupt kill** (`kill -9`, power loss) leaves device in streaming mode. Recovery requires `--release` or power-cycle headset.
- **Windows BLE** disconnect may throw non-fatal errors — caught and logged as warnings.
- **Multi-device** max tested: 3 simultaneous headbands.
- **Per-device connect** requires the device to have been discovered in the current CLI session. If CLI was restarted, run **Scan / Restart** first.
- **ESP32 reset disconnects all headsets:** Any COM4 open/close or ESP32 reboot drops all BLE connections. Headbands may need power-cycling to recover.
- **2M PHY / DLE incompatible:** Headband Pro does not support 2M PHY or Data Length Extension negotiation. Attempting to enable these causes connection failures. Firmware uses 1M PHY only.

## Gateway WebSocket API

Full protocol documentation for third-party clients (visualizers, TD, custom agents):  
**`docs/protocols/gateway-websocket-api.md`**

## Recent Fixes (2026-05-01)

### Bridge serial disconnect crash
`ERR_STREAM_DESTROYED` crashed the bridge when the TCP relay or serial connection dropped.

**Fix:**
- `serial-transport.ts`: `send()` checks `socket.destroyed` / `port.isOpen` before writing, rejecting gracefully instead of throwing.
- `index.ts`: `serial.on('error')` triggers `shutdown()` to stop timers cleanly. Timer callbacks catch `send()` rejections.

### Reverted PHY/DLE optimizations
Firmware changes to enable 2M PHY + Data Length Extension broke Headband Pro compatibility (connection failures, bonding issues).

**Fix:** Reverted `ble_gap_set_prefered_le_phy()` and `ble_gap_write_sugg_def_data_len()` calls. Firmware uses default 1M PHY. Stable 1-device streaming confirmed at 250 Hz.

## Recent Fixes (2026-04-26)

### Multi-device scan race condition
`device-manager.ts` previously used `requestDevice()` which returns only the **first** matching device. When multiple headsets advertise with different intervals, this caused non-deterministic discovery (e.g. device 2 replacing device 3).

**Fix:** `scan()` now uses `Bluetooth.getDevices({ allowAllDevices: true })` to collect **all** advertising devices during `scanTime`, then filters by name prefix. This ensures stable discovery of all 3 headsets in a single scan pass.

### Device labels changed to numbers
Lab inventory colors (`white`, `new`, `onboarded`) replaced with user-assigned numbers:
| MAC | Serial | Label |
|-----|--------|-------|
| `c3:d3:02:0e:6a:a8` | 820976 | **1** |
| `fc:e3:27:df:34:61` | 822058 | **2** |
| `c1:ce:e2:e5:3b:a8` | 822204 | **3** |
| `c0:33:3e:e4:e5:1c` | 821654 | **4** |
| `c1:b9:9b:4e:88:70` | 822222 | **5** |
| `d3:78:f1:2d:93:bd` | 822273 | **6** |

Updated in: `packages/neiry-ble-core/src/devices.ts`, `apps/cli/src/tools/hotswap/lib/state.py`.

---

## BLE Advertisement Serial Decoding (2026-04-30)

Headband Pro broadcasts factory serial number in BLE advertisement manufacturer data (Company ID 65535). No pairing or SDK required.

### Format
```
[0-1] Company ID: 0xFFFF
[2-3] Header: 0x08 0x01
[4-6] Serial: uint24 little-endian
[7-10] Midfix: 0x0C 0x50 0x06 0x01
[11] Suffix: variable
```

### Python decode
```python
import struct
serial = struct.unpack('<I', payload[2:5] + b'\x00')[0]
```

### Auto-scan script
```bash
# List all advertising Headbands with decoded serials
python scripts/scan-and-register-devices.py

# Auto-register new devices into codebase
python scripts/scan-and-register-devices.py --register
```

Full protocol doc: `docs/protocols/ble-device-discovery.md`

## System Status Snapshot (2026-05-01)

### Current Versions
- `@neiry/cli v1.3.0`
- `@neiry/dashboard v2.0.0`
- `@neiry/esp32-bridge v0.2.0`
- `@neiry/esp32-firmware v0.3.0` (LED v2.0)
- `@neiry/ble-core v0.2.0`

### Verified Working
| Component | Status | Details |
|-----------|--------|---------|
| 1-device streaming | ✅ Stable | 150+ sec, 2200+ packets, LSL `Neiry-8870` |
| Bridge serial crash | ✅ Fixed | Graceful shutdown on `ECONNRESET` |
| LED indication v2.0 | ✅ Active | 15 states + flash events + rainbow |
| Binary protocol | ✅ Active | 112-byte packets, 4ch @ 250 Hz |
| LSL export | ✅ Active | `Neiry-<id>` streams, 4ch @ 250 Hz |
| Multi-device (2-3) | ⏳ Pending | Requires device 4 power-cycle |
| 2M PHY / DLE | ❌ Reverted | Incompatible with Headband Pro |

### Active Branch
`feat/esp32-multi-device` — latest: `4599aca`

### Known Blockers
- **Device 4** (`c0:33:3e:e4:e5:1c`, S/N 821654): stuck in phantom connected state after ESP32 reset. **Recovery:** power-cycle required.
- **Device 6** (`d3:78:f1:2d:93:bd`, S/N 822273): battery status unknown. Check charge before testing.

### LED Quick Reference
```
Boot        → dark blue   (IDLE)
Searching   → orange pulse (SCANNING)
Found       → cyan flash   (FOUND)
Connecting  → white pulse  (CONNECTING)
Connected   → green solid  (CONNECTED_N)
Streaming 1 → green pulse  (STREAMING_1)
Streaming 2 → green pulse  (STREAMING_2)
Streaming 3 → 🌈 RAINBOW   (STREAMING_3)
Searching+  → yellow-green (MIXED_SCAN_N)
Error       → red blink    (ERROR)
Recovery    → orange-red   (RECOVERING)
```

## Version
