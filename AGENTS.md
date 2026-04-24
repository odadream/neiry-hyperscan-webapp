# Neiry Hyperscan WebApp — Agent Guide

## Project Overview

Multi-device EEG streaming pipeline for Neiry Headband Pro. Collects BLE EEG data, processes it with FFT bandpower DSP, and streams via LSL/OSC/WebSocket.

## Architecture

```
Headband (BLE) → CLI (TypeScript) → LSL Bridge (Python) → OSC → Visualizer
                                    ↓
                              EEG Collector (CSV)
```

### Key Components

| Component | Tech | Purpose |
|-----------|------|---------|
| `apps/cli/src/index.ts` | TypeScript | Main CLI, BLE discovery, connection management |
| `apps/cli/src/lsl-bridge-with-dsp.py` | Python | LSL outlet + FFT bandpower + intersync correlation |
| `apps/cli/src/eeg-collector.ts` | TypeScript | CSV writer + LSL exporter |
| `apps/cli/src/connection-watchdog.ts` | TypeScript | Auto-reconnect on packet timeout |
| `apps/cli/src/process-manager.ts` | TypeScript | Prevents concurrent CLI instances |
| `apps/visualizer/` | HTML/JS | Real-time diagnostic dashboard |

## Development Standards

### TypeScript
- **Strict mode enabled** (`strict: true` in tsconfig.json)
- All functions must have explicit return types
- No `any` types in new code (existing `any` flagged as warning)
- Use `void` operator for intentionally unawaited Promises

### Code Quality
- **ESLint v9** with `typescript-eslint` recommended + type-aware rules
- **Prettier** with 100 char line width, single quotes
- Run before commit: `npx tsc --noEmit && npx eslint src/`

### Python
- Use `pylsl` for LSL, `numpy` for DSP, `pythonosc` for OSC
- Python files in `apps/cli/src/` are executed by Node via `child_process.spawn`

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
3. Disconnect GATT
4. Wait 3s for BLE stack cleanup
5. Release process lock

## Commands

```bash
# Development
npx tsx src/index.ts --auto --max-devices 3 --duration 60

# Process management
npx tsx src/index.ts --status
npx tsx src/index.ts --kill-stale
npx tsx src/index.ts --release

# Diagnostics
npx tsx src/index.ts --diagnose
npx tsx src/index.ts --diagnose-device

# Testing
npx tsx src/tools/stress-test.ts

# Linting
npx tsc --noEmit
npx eslint src/
npx prettier --check src/
```

## Known Limitations

- **Abrupt kill** (`kill -9`, power loss) leaves device in streaming mode. Recovery requires `--release` or power-cycle headset.
- **Windows BLE** disconnect may throw non-fatal errors — caught and logged as warnings.
- **Multi-device** max tested: 3 simultaneous headbands.

## Version

Current: `@neiry/cli v1.1.0`
