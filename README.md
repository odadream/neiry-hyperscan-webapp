# Neiry Hyperscan WebApp

Multi-device EEG streaming pipeline for Neiry Headband Pro. Collects BLE EEG data (ESP32-C5 central or Windows CLI), processes it with FFT bandpower DSP, and streams via LSL/OSC/WebSocket.

## Quick Start

### Prerequisites

- **Node.js** v22+
- **Python** 3.12+ with `pylsl`, `numpy`, `pythonosc` (DSP engine and validation scripts)
- **Windows** with Bluetooth LE support (lab host)
- **Chrome/Edge** browser (for Web Bluetooth / dashboard)

```bash
# Install Node dependencies (workspace root)
npm install

# Install Python dependencies (CLI validation + DSP)
pip install pylsl numpy pythonosc scipy
```

## Running the System

**Canonical lab runbook** (cold start, layered debug, shutdown): [`docs/ops/lab-pipeline-runbook.md`](docs/ops/lab-pipeline-runbook.md).

| Scenario | Command (repo root, PowerShell 7) |
|----------|-----------------------------------|
| **Help** (all launcher flags) | `pwsh -NoProfile -File .\scripts\start-services.ps1 -Help` |
| **Typical lab** (Gateway + Dashboard + ESP fleet) | `.\scripts\start-services.ps1 -KillStale -ApplyHeadsetPartition` |
| **With DSP** | add `-WithDsp` and tune `-DspDelaySec` (e.g. `15`) |
| **With TouchDesigner OSC splitter** | add `-TouchDesigner` |
| **Headless / no ESP** (Gateway + Dashboard only) | `.\scripts\start-services.ps1 -KillStale -NoEsp` |
| **Windows BLE CLI** (debug only; do not use same headsets as ESP) | add `-WithCli` — see [`docs/ops/refactor-esp32-primary-pipeline.md`](docs/ops/refactor-esp32-primary-pipeline.md) |
| **Automated preflight + stack** | `pwsh -NoProfile -File .\scripts\lab-cold-start-automation.ps1 -KillStale` |
| **Stop** | `.\scripts\stop-services.ps1` |

**Legacy** single-command / HTTP pipeline launchers live under [`scripts/legacy/`](scripts/legacy/) — deprecated; use `start-services.ps1`.

### CLI-only (no Gateway stack)

For Windows BLE parity or SDK handover without the full stack:

```bash
cd apps/cli
npx tsx src/core/index.ts --auto --max-devices 3 --duration 60
npx tsx src/core/index.ts --status
npx tsx src/core/index.ts --kill-stale
npx tsx src/core/index.ts --release
npx tsx src/core/index.ts --diagnose
```

## Development Tools

```bash
cd apps/cli

# Signal generator (creates synthetic EEG with known band powers)
python src/tools/diagnostic/signal-generator.py

# Test bridge (injects synthetic signals without hardware)
python src/tools/diagnostic/test-bridge.py --signal sine_alpha --duration 30

# Stress test (automated multi-device testing)
npx tsx src/tools/diagnostic/stress-test.ts

# Raw BLE dump
npx tsx src/tools/diagnostic/raw-dump.ts --duration 10 --mode signal+resist

# BLE discovery scan
npx tsx src/tools/development/ble-discovery.ts
```

## Project Structure

```
neiry-hyperscan-webapp/
├── apps/
│   ├── cli/                    # Windows BLE CLI (TypeScript)
│   │   ├── src/core/           # Production modules
│   │   ├── src/tools/          # Diagnostics, validation, hotswap
│   │   └── src/legacy/         # Deprecated Python LSL/OSC helpers
│   ├── dashboard/              # React operator UI
│   ├── gateway/                # WebSocket + OSC aggregation
│   ├── esp32-firmware/         # ESP-IDF v5.5 NimBLE central (C)
│   ├── esp32-bridge/           # Serial → LSL + Gateway events (Node)
│   ├── dsp-engine/             # LSL inlets → bandpower → OSC to Gateway
│   └── visualizer/             # WebGL diagnostic viewer
├── packages/neiry-ble-core/    # Shared BLE protocol library
├── audit/                      # Static audit workspace
├── scripts/                    # PowerShell/Python automation (see lab runbook)
│   └── legacy/                 # Deprecated launchers (start-real, pipeline-launcher, …)
├── docs/                       # Documentation (ONLY here)
│   ├── architecture/
│   ├── protocols/
│   └── ops/
└── var/                        # Runtime data (gitignored)
    ├── data/
    ├── logs/
    ├── captures/
    └── temp/
```

## Architecture

**Planned system (ESP fleet, Gateway v2, DSP engine, rollout phases):** [`docs/architecture/planned-architecture-master.md`](docs/architecture/planned-architecture-master.md).

**Typical lab data path (ESP-primary):**

```
Headband (BLE) → ESP32-C5 (firmware) → USB → esp32-bridge → LSL
    → dsp-engine (Python) → OSC :7000 → Gateway (WS :8081) → Dashboard / TouchDesigner
```

| Component | Role |
|-----------|------|
| `apps/esp32-firmware/` | NimBLE central, per-device sessions, serial JSONL + binary stream |
| `apps/esp32-bridge/` | LSL outlets, optional TCP `serial-relay`, Gateway client |
| `apps/dsp-engine/` | Multi-inlet LSL, bandpower / sync features, OSC to Gateway |
| `apps/gateway/` | Unifier, frame mode, health, fleet HTTP, WebSocket API |
| `apps/dashboard/` | Operator UI, ESP fleet controls |
| `apps/cli/src/core/` | Windows BLE path (optional `-WithCli`); validation tools |

Legacy CLI-only LSL/OSC scripts (`apps/cli/src/legacy/*.py`) remain for reference; the **default** lab path is ESP → bridge → LSL → DSP → Gateway. See [`docs/architecture/system-dataflow.md`](docs/architecture/system-dataflow.md).

## Data Output

- **EEG data**: `var/data/session_<timestamp>/` or DSP sessions under `var/data/sessions/` (see runbooks)
- **Logs**: `var/logs/` (JSONL, cycle logs, gateway health)
- **Temp**: `var/temp/` (auto-cleaned)

## Known Limitations

- **Abrupt kill** (`kill -9`) leaves device in streaming mode. Use `--release` or power-cycle headset.
- **Windows BLE** disconnect may throw non-fatal warnings.
- **Multi-device** max tested: 3 simultaneous headbands per ESP32-C5 (fleet scales with multiple modules).

## Version

Root workspace: `neiry-hyperscan` **v0.7.0** — see root [`package.json`](package.json) for app package versions.
