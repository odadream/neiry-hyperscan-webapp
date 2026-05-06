# Neiry Hyperscan WebApp — Agent Guide

> **🚨 AGENT MUST READ FIRST:** [`docs/ops/GOLDEN_RULES.md`](docs/ops/GOLDEN_RULES.md) — hard-won rules, anti-patterns, checklists, and decision trees. Reading this prevents 80% of repeat mistakes.

> **Planned architecture (single entry):** [`docs/architecture/planned-architecture-master.md`](docs/architecture/planned-architecture-master.md) — target system, current vs hall, consolidated implementation roadmap (tracks E/G/D/C/O). Use this when planning or changing ingestion, Gateway, DSP, or fleet layout.

## Project Overview

Multi-device EEG streaming pipeline for Neiry Headband Pro. Collects BLE EEG data, processes it with FFT bandpower DSP, and streams via LSL/OSC/WebSocket.

## Directory Structure

```
neiry-hyperscan-webapp/
├── apps/
│   ├── cli/                    # Main CLI application (Node.js + TypeScript)
│   │   ├── src/
│   │   │   ├── core/           # Production modules (NEVER import from tools/)
│   │   │   │   ├── index.ts            # Entry point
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
│   ├── visualizer/             # Real-time WebGL visualizer
│   ├── esp32-firmware/         # ESP32-C5 BLE central firmware (ESP-IDF v5.5)
│   │   ├── main/app_main.c     # NimBLE central, sessions[], LED v2.0
│   │   └── managed_components/ # Vendor components (led_strip, …)
│   └── esp32-bridge/           # Node.js bridge: ESP32 serial -> LSL/Gateway
│       ├── src/                # TypeScript sources
│       └── scripts/            # Python helpers (serial-relay.py, debug/)
│
├── packages/
│   └── neiry-ble-core/         # Shared BLE protocol library
│
├── scripts/                    # Automation scripts
│   ├── start-services.ps1      # Gateway + Dashboard + ESP fleet (orchestrator); -WithCli for Windows BLE debug; -WithDsp for dsp-engine
│   ├── stop-services.ps1       # Graceful shutdown
│   ├── com-port-guard.ps1      # Release COM4 from stale ESP processes
│   ├── esp32-test-orchestrator.ps1
│   ├── e0-edge-gate.ps1         # E0: LSL gate for 1 ESP x 3 streams (see docs/ops/e0-edge-gate.md)
│   ├── e1-multi-bridge-gate.ps1 # E1: fleet /health + multi-stream LSL (see docs/ops/e1-multi-bridge.md)
│   └── legacy/                 # Deprecated scripts (see README)
│
├── docs/                       # Documentation (ONLY here)
│   ├── architecture/           # System design docs (start: planned-architecture-master.md)
│   ├── protocols/              # BLE, OSC, LSL protocols
│   ├── research/               # Investigation notes (current + archive/)
│   ├── ops/                    # Runbooks and procedures
│   └── devices/                # Hardware/device profiles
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

### `apps/esp32-firmware/` — ESP32-C5 BLE Central Firmware
- **What goes here**: ESP-IDF (v5.5) project for the ESP32-C5 dev kit acting as
  BLE central for up to 3 Headband Pro devices.
- **Entry point**: `main/app_main.c` (NimBLE central + per-device
  `sessions[MAX_DEVICES]` + LED v2.0 state machine).
- **Build artifacts**: `build/` is gitignored; produced by `idf.py build`.
- **Environment**: see `docs/ops/esp32-environment-source-of-truth.md` for the
  pinned IDF version, COM port and toolchain.
- **Scale roadmap (12 devices) + single-ESP exit criteria:**
  `docs/architecture/esp32-roadmap-12-devices.md`,
  `docs/architecture/esp32-single-esp-prerequisites.md`.

### `apps/esp32-bridge/` — Node.js Bridge (ESP32 -> LSL/Gateway)
- **What goes here**: TypeScript service that reads JSONL + 112-byte binary
  EEG packets from the ESP32 over USB serial and republishes them as LSL
  outlets (`Neiry-<id>`) and Gateway WebSocket events.
- **Production source**: `src/` (compiled to `dist/`).
- **Python helpers**: `scripts/serial-relay.py` (production TCP-to-serial
  workaround for `serialport` v13 + USB Serial/JTAG on Windows) and
  `scripts/debug/` (ad-hoc probes, not part of any test suite). Detailed
  protocol notes live in `docs/research/esp32-multi-device-pipeline.md`.
- **Module identity (E1/E2/E3)**: `ESP32_MODULE_ID` ⇄ EFUSE MAC mapping is
  the single source of truth in `docs/devices/esp32-edge-registry.json`.
  The bridge cross-checks it against `bridge.ready` payload at startup
  (warning `edge-registry-mismatch` on swapped USB cable). Runbook:
  `docs/ops/esp32-edge-registry.md`.

### `docs/` — Documentation
- **Rule**: ALL documentation goes here, scattered `.md` files are forbidden
- **Subdirectories**:
  - `architecture/` — System design, audit reports
  - `protocols/` — BLE, OSC, LSL protocol specs
  - `research/` — Investigation notes (current); `research/archive/` holds
    superseded handoffs kept for traceability
  - `ops/` — Runbooks, procedures, pairing guides
  - `devices/` — Hardware / firmware device profiles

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
- **PowerShell:** [PSScriptAnalyzer](https://github.com/PowerShell/PSScriptAnalyzer) (`Install-Module PSScriptAnalyzer -Scope CurrentUser`), settings in repo root `PSScriptAnalyzerSettings.psd1`; run `npm run lint:ps` or see `docs/ops/powershell-lint.md` (also `audit` module `powershellLint`).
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
# Default: Gateway + Dashboard + ESP32 multi-bridge orchestrator (production ingress).
# Use -ResolveEsp if var/temp/esp32-modules.json is missing. Omit ESP with -NoEsp (headless/audit).
.\scripts\start-services.ps1

# Start with cleanup (stop prior Neiry stack: Neiry cmd + repo apps/*/node only; free 8081 if ours; lock)
.\scripts\start-services.ps1 -KillStale

# Add Windows BLE CLI (debug / parity with legacy pipeline) — not default
.\scripts\start-services.ps1 -WithCli

# Full v3 hall stack: default stack + DSP engine (LSL must be up; use -DspDelaySec to tune)
.\scripts\start-services.ps1 -KillStale -WithDsp -MaxDevices 12

# Lab fleet (E1–E3 + headsets 4–7): BLE adv preflight, resolve COM→E*, headset MAC partition, then stack
pwsh -NoProfile -File .\scripts\lab-cold-start-automation.ps1 -KillStale

# Same stack with partition only (profile already has correct COM ports)
.\scripts\start-services.ps1 -KillStale -ApplyHeadsetPartition

# Stop all services gracefully
.\scripts\stop-services.ps1

# Force-kill any remaining processes
.\scripts\stop-services.ps1 -Force
```

Runbook (ESP primary ingress, dashboard fleet commands, rollback): [`docs/ops/refactor-esp32-primary-pipeline.md`](docs/ops/refactor-esp32-primary-pipeline.md).

Lab pipeline — единый runbook (запуск по слоям, cold start, shutdown): [`docs/ops/lab-pipeline-runbook.md`](docs/ops/lab-pipeline-runbook.md). Краткое перенаправление: [`docs/ops/system-cold-start-shutdown.md`](docs/ops/system-cold-start-shutdown.md).

Cycle logging (`runId`, operator `note.ps1`, `cycle-report.ps1`): [`docs/ops/cycle-logging.md`](docs/ops/cycle-logging.md).

### Production readiness audit (pre-PR)
Static checks + optional headless stack + smoke wrappers (no BLE/ESP by default). See [`docs/ops/audit-loop.md`](docs/ops/audit-loop.md).
```powershell
pwsh -NoProfile -File .\scripts\audit.ps1           # static + live (frees 8081/8082/5173)
pwsh -NoProfile -File .\scripts\audit.ps1 -StaticOnly
```

### COM port lock helper (ESP32)
Run before any flash/orchestrator session to release `COM4` from stale bridge or
orchestrator processes. Does NOT touch unrelated user software. Full protocol:
[`docs/ops/com-port-lock-protocol.md`](docs/ops/com-port-lock-protocol.md).
```powershell
pwsh -NoProfile -File .\scripts\com-port-guard.ps1 -Port COM4 -ControlPort 18777
```
Exit code `0` — port is free; `1` — held by an external holder.

### Runtime cleanup (var/)
Reclaim disk space under `var/` (logs, capsule logs, temp, optionally EEG
sessions). Always wipes `var/temp/`; uses `-KeepDays` retention for the rest.
EEG CSV sessions are protected unless `-IncludeData` is passed.
```powershell
# Preview what would be deleted (default retention: 7 days)
pwsh -NoProfile -File .\scripts\clean-runtime.ps1 -DryRun

# Actually delete (logs/temp only, keep last 7 days)
pwsh -NoProfile -File .\scripts\clean-runtime.ps1 -KeepDays 7

# Aggressive: also drop EEG sessions older than 3 days
pwsh -NoProfile -File .\scripts\clean-runtime.ps1 -KeepDays 3 -IncludeData
```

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

**See also (canonical vs this v2.1 snapshot):** current Dashboard v3 UI, fleet commands, and WS contracts — [`docs/ops/dashboard-v3.md`](docs/ops/dashboard-v3.md). ESP-primary ingress (`source` / `moduleId`, `-WithCli`) — [`docs/ops/refactor-esp32-primary-pipeline.md`](docs/ops/refactor-esp32-primary-pipeline.md). Rollout log (G-A…G-D, E-primary) — [`docs/architecture/planned-architecture-master.md`](docs/architecture/planned-architecture-master.md) §10.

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
- **Node.js `serialport` v13 incompatibility (Windows + ESP32-C5 USB Serial/JTAG):** `serialport` v13.0.0 successfully opens the port but receives **zero bytes**. Python `pyserial` reads the same port correctly. Production workaround: use the Python TCP relay (`apps/esp32-bridge/scripts/serial-relay.py`) and connect the bridge via `tcp:127.0.0.1:<relayPort>` (single-board tutorials often use `5555`; `scripts/resolve-esp32-modules.ps1` defaults to **`5570+`** per module so fleets avoid TCP collisions with other desktop stacks on `5555-5559`).
- **Baud rate:** Bridge opens at 921600. USB Serial/JTAG ignores baud, but external UART dongles must match.
- **NVS & bonding:** Standard `idf.py flash` preserves NVS. `erase-flash` destroys it. If bonding is lost after flash, it's usually because the headband was bonded elsewhere, not because of the flash itself.
- **Serial corruption:** If JSONL lines appear concatenated/broken (e.g. `{"type":"diag.state"...{"type":"diag.tick"...}}`), this is a firmware-level `vprintf`/`fflush` race under rapid `emit_serial_json()` calls. Fix requires firmware change + reflash.
- **Bridge ready timeout:** Bridge waits 10s for `bridge.ready`, then falls back to ping. If both fail, use `idf.py monitor` to see boot log.
- **USB Serial/JTAG COM4 reset:** Opening COM4 (even with DTR=False, RTS=False) triggers `rst:0x15 (USB_UART_HPSYS)`, resetting the ESP32. This disconnects all connected headsets and may leave them in a **stuck state** (LED solid green, no data, won't reconnect).
- **Headband stuck after ESP32 reset:** If a headset was streaming when ESP32 resets, it may remain in a phantom "connected" state (LED solid green, no advertisements, no services). **Recovery:** power-cycle the headset (long press ~5s to turn off, short press ~2s to turn on). Pairing mode is NOT required if bonding keys are intact on the ESP32 side.
- **Bridge crash on serial disconnect:** Prior to 2026-05-01, `ERR_STREAM_DESTROYED` would crash the bridge when the TCP/serial connection dropped. Fixed: `send()` now checks `socket.destroyed`/`port.isOpen`, and timers catch send rejections.

## ESP32-C5 LED Indication

LED state is **auto-calculated every 50 ms** from live per-session data
(15 base states + 6 transient flash events; rainbow when all 3 devices
stream). Full specification with the state machine, brightness profile and
multi-device example sequence:
[`docs/ops/esp32-led-indication.md`](docs/ops/esp32-led-indication.md).

Quick LED reference:
```
Boot        → dark blue   (IDLE)
Searching   → orange pulse (SCANNING)
Found       → cyan flash   (FOUND)
Connecting  → white pulse  (CONNECTING)
Connected   → green solid  (CONNECTED_N)
Streaming N → green pulse  (STREAMING_N)
Streaming 3 → 🌈 RAINBOW   (STREAMING_3)
Searching+  → yellow-green (MIXED_SCAN_N)
Error       → red blink    (ERROR)
Recovery    → orange-red   (RECOVERING)
```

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

**See also:** same canonical links as under [Dashboard v2.1 Changes](#dashboard-v21-changes) — [`docs/ops/dashboard-v3.md`](docs/ops/dashboard-v3.md), [`docs/ops/refactor-esp32-primary-pipeline.md`](docs/ops/refactor-esp32-primary-pipeline.md), [`docs/architecture/planned-architecture-master.md`](docs/architecture/planned-architecture-master.md) §10.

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
| `d3:a1:df:fd:ec:98` | 822096 | **7** |

Updated in: `packages/neiry-ble-core/src/devices.ts`, `apps/cli/src/tools/hotswap/lib/state.py`.

**See also:** canonical post-rollout docs — [`docs/ops/dashboard-v3.md`](docs/ops/dashboard-v3.md), [`docs/ops/refactor-esp32-primary-pipeline.md`](docs/ops/refactor-esp32-primary-pipeline.md), [`docs/architecture/planned-architecture-master.md`](docs/architecture/planned-architecture-master.md) §10.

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

## ESP32 Multi-Device Pipeline Status

The current state of the ESP32-C5 multi-device EEG relay (firmware + bridge),
including fix timeline, validation results, open issues and reproduction
recipes, is consolidated in:
[`docs/research/esp32-multi-device-pipeline.md`](docs/research/esp32-multi-device-pipeline.md).

Quick view:
- 1-device: stable @ 250 Hz over LSL.
- 2-device: stable @ ~250 Hz per device.
- 3-device: connects reliably; rate caps at ~95–125 Hz / device pending
  conn-param-override stabilisation. See open issues in the consolidated note.

Active git branch varies by workspace — verify with `git branch --show-current`. The consolidated research note states which branch the measurements used.

## Version
