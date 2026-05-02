# Neiry Hyperscan WebApp

Multi-device EEG streaming pipeline for Neiry Headband Pro. Collects BLE EEG data, processes it with FFT bandpower DSP, and streams via LSL/OSC/WebSocket.

## Quick Start

### Prerequisites

- **Node.js** v22+
- **Python** 3.12+ with `pylsl`, `numpy`, `pythonosc`
- **Windows** with Bluetooth LE support
- **Chrome/Edge** browser (for Web Bluetooth)

```bash
# Install Node dependencies
npm install

# Install Python dependencies
pip install pylsl numpy pythonosc scipy
```

## Running the System

### Option 1: Single-Command Launcher (Recommended)

```powershell
# PowerShell 7
pwsh -File scripts/start-real.ps1 -Devices 3
```

This starts:
1. Pipeline launcher with HTTP API (port 9000)
2. CLI with auto-discovery and connection
3. LSL Bridge with DSP
4. Waits for devices, then starts streaming

### Option 2: Manual Step-by-Step

```bash
# Terminal 1: Start pipeline launcher
cd apps/cli
python ../../scripts/pipeline-launcher.py

# Terminal 2: Start CLI with auto-connect
cd apps/cli
npx tsx src/core/index.ts --auto --max-devices 3 --duration 0

# Terminal 3: Start visualizer
cd apps/visualizer
npx serve .
```

### Option 3: Diagnostic Mode (No Hardware)

```bash
cd apps/cli
npx tsx src/core/index.ts --diagnose
```

## CLI Commands

```bash
cd apps/cli

# Auto-connect up to 3 devices, stream for 60 seconds
npx tsx src/core/index.ts --auto --max-devices 3 --duration 60

# Check running processes
npx tsx src/core/index.ts --status

# Kill stale processes and release BLE
npx tsx src/core/index.ts --kill-stale

# Gracefully release devices for SDK handover
npx tsx src/core/index.ts --release

# Run diagnostics
npx tsx src/core/index.ts --diagnose

# Profile a specific device
npx tsx src/core/index.ts --diagnose-device --scan-time 30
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
│   ├── cli/                    # Main CLI application
│   │   ├── src/
│   │   │   ├── core/           # Production modules (16 TS + 1 PY)
│   │   │   ├── tools/
│   │   │   │   ├── diagnostic/     # Signal generators, test bridges
│   │   │   │   ├── development/    # BLE discovery, analyzers
│   │   │   │   ├── hotswap/        # Multi-adapter management
│   │   │   │   └── opi-sniffer/    # OrangePi capture tools
│   │   │   └── legacy/         # Deprecated scripts
│   ├── dashboard/              # React web dashboard
│   ├── gateway/                # Gateway service
│   └── visualizer/             # Real-time WebGL visualizer
├── packages/neiry-ble-core/    # Shared BLE protocol library
├── scripts/                    # Automation scripts
│   ├── start-real.ps1          # Single-command launcher
│   └── pipeline-launcher.py    # HTTP API launcher
├── docs/                       # Documentation
│   ├── architecture/           # System design
│   ├── protocols/              # BLE, OSC, LSL specs
│   └── ops/                    # Runbooks and procedures
└── var/                        # Runtime data (gitignored)
    ├── data/                   # EEG CSV sessions
    ├── logs/                   # Structured logs
    ├── captures/               # BLE ETL dumps
    └── temp/                   # Temporary files
```

## Architecture

**Planned system (ESP fleet, Gateway v2, DSP engine, rollout phases):** [`docs/architecture/planned-architecture-master.md`](docs/architecture/planned-architecture-master.md).

```
Headband (BLE) → CLI (TypeScript) → LSL Bridge (Python) → OSC → Visualizer
                                    ↓
                              EEG Collector (CSV)
```

| Component | Tech | Purpose |
|-----------|------|---------|
| `apps/cli/src/core/index.ts` | TypeScript | Main CLI, BLE discovery, connection management |
| `apps/cli/src/core/lsl-bridge-with-dsp.py` | Python | LSL outlet + FFT bandpower + intersync correlation |
| `apps/cli/src/core/eeg-collector.ts` | TypeScript | CSV writer + LSL exporter |
| `apps/cli/src/core/connection-watchdog.ts` | TypeScript | Auto-reconnect on packet timeout |
| `apps/cli/src/core/process-manager.ts` | TypeScript | Prevents concurrent CLI instances |
| `apps/visualizer/` | HTML/JS/WebGL | Real-time diagnostic dashboard |

## Data Output

- **EEG data**: `var/data/session_<timestamp>/eeg_<device_id>.csv`
- **Logs**: `var/logs/session_<timestamp>.jsonl` + `.md` report
- **Temp**: `var/temp/` (auto-cleaned)

## Known Limitations

- **Abrupt kill** (`kill -9`) leaves device in streaming mode. Use `--release` or power-cycle headset.
- **Windows BLE** disconnect may throw non-fatal warnings.
- **Multi-device** max tested: 3 simultaneous headbands.

## Version

`@neiry/cli v1.1.0`
