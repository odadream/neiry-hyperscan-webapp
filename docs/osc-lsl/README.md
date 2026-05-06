# OSC & LSL Documentation

> **Legacy CLI-only пайплайн.** Ниже — схемы и команды для `apps/cli/src/legacy/lsl-bandpower-osc.py`, `lsl-intersync-osc.py`, `apps/visualizer/src/osc-bridge.py` и WebSocket **`:8080`** на визуализаторе. В **текущем** лабораторном стенде ingress: ESP32 → `esp32-bridge` → LSL → `apps/dsp-engine` → Gateway **WebSocket `:8081`**. См. [`../ops/lab-pipeline-runbook.md`](../ops/lab-pipeline-runbook.md), [`../protocols/gateway-websocket-api.md`](../protocols/gateway-websocket-api.md), [`../architecture/planned-architecture-master.md`](../architecture/planned-architecture-master.md).

> Полная документация по потоковой передаче данных в проекте Neiry Hyperscan WebApp.
> Covers OSC output, LSL streaming, data flow, integration with TouchDesigner and other software.
> **Version:** 2026-04-25 (post-restructure)

---

## Table of Contents

1. [Architecture Overview](#1-architecture-overview)
2. [LSL (Lab Streaming Layer)](#2-lsl-lab-streaming-layer)
   - 2.1 [What is LSL](#21-what-is-lsl)
   - 2.2 [LSL in This Project](#22-lsl-in-this-project)
   - 2.3 [LSL Files Reference](#23-lsl-files-reference)
   - 2.4 [LSL Stream Format](#24-lsl-stream-format)
   - 2.5 [LSL Data Flow](#25-lsl-data-flow)
3. [OSC (Open Sound Control)](#3-osc-open-sound-control)
   - 3.1 [What is OSC](#31-what-is-osc)
   - 3.2 [OSC in This Project](#32-osc-in-this-project)
   - 3.3 [OSC Files Reference](#33-osc-files-reference)
   - 3.4 [OSC Address Reference](#34-osc-address-reference)
   - 3.5 [OSC Data Flow](#35-osc-data-flow)
4. [Complete Pipeline](#4-complete-pipeline)
   - 4.1 [Real Device Mode](#41-real-device-mode)
   - 4.2 [Simulator Mode](#42-simulator-mode)
   - 4.3 [Port Map](#43-port-map)
5. [TouchDesigner Integration](#5-touchdesigner-integration)
   - 5.1 [Quick Start](#51-quick-start)
   - 5.2 [OSC In CHOP](#52-osc-in-chop)
   - 5.3 [OSC Splitter Setup](#53-osc-splitter-setup)
   - 5.4 [Python CHOP (LSL Direct)](#54-python-chop-lsl-direct)
   - 5.5 [Channel Naming in TD](#55-channel-naming-in-td)
6. [Configuration & Tuning](#6-configuration--tuning)
   - 6.1 [Band Power Parameters](#61-band-power-parameters)
   - 6.2 [Inter-Sync Parameters](#62-inter-sync-parameters)
   - 6.3 [OSC Ports](#63-osc-ports)
7. [Troubleshooting](#7-troubleshooting)
8. [Appendix: File Index](#8-appendix-file-index)

---

## 1. Architecture Overview

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                         NEIRY HYPERSCAN — DATA FLOW                         │
├─────────────────────────────────────────────────────────────────────────────┤
│                                                                             │
│  [Headband Pro] ──BLE──► [CLI/core/index.ts] ──JSON──► [lsl-bridge.py]    │
│       (250Hz)              (webbluetooth/SimpleBLE)      (pylsl)            │
│                              │                         │                    │
│                              │                         ▼                    │
│                              │                    [LSL Network]             │
│                              │                    (UDP multicast)           │
│                              │                         │                    │
│                              ▼                         ▼                    │
│                        [CSV files]               [lsl-bandpower-osc.py]     │
│                        (var/data/)                    (DSP + FFT)           │
│                              │                         │                    │
│                              │                         ▼                    │
│                              │                    [OSC UDP]                  │
│                              │                         │                    │
│                              ▼                         ▼                    │
│                     [osc-battery.ts]            [osc-splitter.py]           │
│                     (UDP:7002)                    (fan-out)                 │
│                              │                    /      \                  │
│                              │                   /        \                 │
│                              ▼                  ▼          ▼                │
│                         [Visualizer]      [osc-bridge.py]  [TouchDesigner]  │
│                         (WebSocket)       (OSC→WS:8080)     (OSC In CHOP)   │
│                              │                │                             │
│                              ▼                ▼                             │
│                         [main.js]        [Browser]                          │
│                    (Three.js/WebGL)    (index.html)                         │
│                                                                             │
│  [lsl-intersync-osc.py] ──OSC──► (sync metrics, same path)                 │
│  [lsl-simulator.py] ──LSL──► (test pipeline without real devices)          │
│                                                                             │
└─────────────────────────────────────────────────────────────────────────────┘
```

**Key insight:** The pipeline is modular. Each stage can run independently:
- LSL streams are discoverable by any LSL-capable software
- OSC messages can be received by any OSC-capable software
- You can consume data at LSL stage (raw EEG 250 Hz) or OSC stage (processed features 10-30 Hz)

---

## 2. LSL (Lab Streaming Layer)

### 2.1 What is LSL

**Lab Streaming Layer** is a standard protocol for time-synchronized streaming of physiological data. It is widely used in neuroscience, BCI, and EEG research.

Key features:
- **Auto-discovery:** Consumers find streams by type/name without hardcoded addresses
- **Time synchronization:** Built-in clock synchronization across machines
- **Lossless transport:** TCP-based with backpressure handling
- **Standard format:** Stream metadata (channels, units, sample rate) is self-describing

LSL is supported by:
- MATLAB (via `labstreaminglayer` toolbox)
- Python (`pylsl`)
- C/C++ (native liblsl)
- Unity (LSL4Unity)
- TouchDesigner (via Python CHOP + `pylsl`)
- Many EEG software packages (OpenViBE, EEGLAB, etc.)

### 2.2 LSL in This Project

LSL serves as the **intermediate transport layer** between raw EEG acquisition and DSP processors.

```
Raw EEG (250 Hz, 4 ch) ──► LSL Stream ──► Band Power Processor
                                    ──► Inter-Sync Processor
                                    ──► LabRecorder
                                    ──► Any LSL consumer
```

**Why LSL?**
1. Decouples acquisition from processing
2. Allows multiple consumers to read the same stream
3. Standard format understood by many tools
4. Built-in time synchronization for multi-device setups

### 2.3 LSL Files Reference

| File | Path | Purpose | Language | Status |
|------|------|---------|----------|--------|
| `lsl-bridge.py` | `apps/cli/src/legacy/lsl-bridge.py` | Receives JSON via stdin, pushes to LSL outlets | Python | ⚠️ Legacy — use `lsl-bridge-with-dsp.py` or `lsl-exporter.ts` |
| `lsl-exporter.ts` | `apps/cli/src/core/lsl-exporter.ts` | Spawns bridge, sends JSON commands | TypeScript | ✅ Active |
| `lsl-bandpower-osc.py` | `apps/cli/src/legacy/lsl-bandpower-osc.py` | Reads LSL → FFT band powers → OSC | Python | ⚠️ Legacy — see `tools/development/` for current scripts |
| `lsl-intersync-osc.py` | `apps/cli/src/legacy/lsl-intersync-osc.py` | Reads LSL → sync metrics → OSC | Python | ⚠️ Legacy |
| `lsl-simulator.py` | `apps/visualizer/src/lsl-simulator.py` | Generates fake LSL EEG streams | Python | ✅ Active |

> **Note:** After monorepo restructure, core modules live in `apps/cli/src/core/` and tools in `apps/cli/src/tools/`. Legacy scripts remain in `apps/cli/src/legacy/` for reference.

### 2.4 LSL Stream Format

Each connected Neiry Headband creates one LSL stream with the following metadata:

```
Stream Name:    Neiry-<device_name>
Type:           EEG
Channel Count:  4
Sample Rate:    250 Hz
Format:         float32
Source ID:      <device_MAC_address>

Channel Labels (in order):
  0: O1
  1: T3
  2: T4
  3: O2

Units:          microvolts (µV)
Manufacturer:   Neiry

Scaling Metadata:
  voltage_range:      2.4
  gain:               6
  reference_voltage:  8388607

Conversion formula (raw → µV):
  µV = raw * (2.4 / 8388607) * (1e6 / 6)
```

### 2.5 LSL Data Flow

```
┌─────────────────┐     ┌──────────────────┐     ┌─────────────────┐
│  EEGCollector   │     │  LSLExporter     │     │  lsl-bridge.py  │
│   (TypeScript)  │────►│  (TypeScript)    │────►│   (Python)      │
│                 │JSON │                  │stdin│                 │
└─────────────────┘     └──────────────────┘     └─────────────────┘
                                                          │
                                                          ▼
                                                   ┌──────────────┐
                                                   │ pylsl Outlet │
                                                   │  (LSL Stream)│
                                                   └──────────────┘
                                                          │
                                    ┌─────────────────────┼─────────────────────┐
                                    ▼                     ▼                     ▼
                             ┌─────────────┐      ┌──────────────┐      ┌─────────────┐
                             │lsl-bandpower│      │lsl-intersync │      │ LabRecorder │
                             │   -osc.py   │      │   -osc.py    │      │  (or other) │
                             └─────────────┘      └──────────────┘      └─────────────┘
```

**Step-by-step:**

1. **EEGCollector.addPoints()** receives parsed EEG points from BLE
2. It immediately calls **lslExporter.pushSample()** with the same data
3. **LSLExporter** groups points by timestamp and sends JSON commands to the Python bridge
4. **lsl-bridge.py** receives JSON via stdin and pushes samples via `pylsl.StreamOutlet`
5. LSL streams are now discoverable on the network

---

## 3. OSC (Open Sound Control)

### 3.1 What is OSC

**Open Sound Control** is a protocol for communication between computers, synthesizers, and other multimedia devices. It is optimized for modern networking and is more flexible than MIDI.

Key features:
- **Address pattern:** Hierarchical URLs like `/neiry/device1/alpha`
- **Type-tagged:** Each argument has a type (float, int, string, blob)
- **UDP-based:** Low latency, fire-and-forget
- **Widely supported:** TouchDesigner, Max/MSP, Pure Data, Resolume, Unity, Unreal Engine

### 3.2 OSC in This Project

OSC is used as the **output protocol** for processed EEG features. It carries:
- Band power values (theta, alpha, beta, gamma)
- Inter-brain synchrony metrics (PLV, wPLI, Coherence)
- Battery levels and connection status

```
LSL Stream (250 Hz raw) ──► DSP Processor ──► OSC (10-30 Hz features)
                                                    │
                              ┌─────────────────────┼─────────────────────┐
                              ▼                     ▼                     ▼
                        [osc-bridge.py]      [TouchDesigner]      [Any OSC app]
                        (WebSocket)          (OSC In CHOP)        (Max/MSP, etc.)
```

### 3.3 OSC Files Reference

| File | Path | Purpose | Language | Status |
|------|------|---------|----------|--------|
| `osc-battery.ts` | `apps/cli/src/core/osc-battery.ts` | Sends battery/status via raw UDP OSC | TypeScript | ✅ Active |
| `lsl-bandpower-osc.py` | `apps/cli/src/legacy/lsl-bandpower-osc.py` | LSL → band powers → OSC | Python | ⚠️ Legacy |
| `lsl-intersync-osc.py` | `apps/cli/src/legacy/lsl-intersync-osc.py` | LSL → sync metrics → OSC | Python | ⚠️ Legacy |
| `osc-splitter.py` | `apps/cli/src/tools/development/osc-splitter.py` | UDP OSC forwarder (1→N) | Python | ✅ Active |
| `osc-bridge.py` | `apps/visualizer/src/osc-bridge.py` | OSC → WebSocket JSON bridge | Python | ✅ Active |
| `demo-generator.py` | `apps/visualizer/src/demo-generator.py` | Direct WebSocket demo data | Python | ⚠️ Deprecated — use launcher or lsl-simulator |

### 3.4 OSC Address Reference

#### Band Power OSC Addresses

| Address Pattern | Example | Value Range | Rate |
|-----------------|---------|-------------|------|
| `/neiry/<device_id>/theta` | `/neiry/df3461/theta` | 0.0 – 1.0 | 30 Hz |
| `/neiry/<device_id>/alpha` | `/neiry/df3461/alpha` | 0.0 – 1.0 | 30 Hz |
| `/neiry/<device_id>/beta` | `/neiry/df3461/beta` | 0.0 – 1.0 | 30 Hz |
| `/neiry/<device_id>/gamma` | `/neiry/df3461/gamma` | 0.0 – 1.0 | 30 Hz |
| `/neiry/all/theta` | `/neiry/all/theta` | 0.0 – 1.0 (avg) | 30 Hz |
| `/neiry/all/alpha` | `/neiry/all/alpha` | 0.0 – 1.0 (avg) | 30 Hz |
| `/neiry/all/beta` | `/neiry/all/beta` | 0.0 – 1.0 (avg) | 30 Hz |
| `/neiry/all/gamma` | `/neiry/all/gamma` | 0.0 – 1.0 (avg) | 30 Hz |

**Device ID format:** Last 6 characters of MAC address, lowercase, without colons.
Example: MAC `fc:e3:27:df:34:61` → device_id `df3461`

#### Inter-Brain Synchrony OSC Addresses

| Address Pattern | Example | Value Range | Rate |
|-----------------|---------|-------------|------|
| `/neiry/sync/<idA>_<idB>/<metric>/<band>` | `/neiry/sync/df3461_e5a1b2/wpli/alpha` | 0.0 – 1.0 | 10 Hz |
| `/neiry/sync/all/<metric>/<band>` | `/neiry/sync/all/wpli/alpha` | 0.0 – 1.0 (avg) | 10 Hz |
| `/neiry/sync/matrix/<metric>/<band>` | `/neiry/sync/matrix/wpli/alpha` | List[float] | 10 Hz |

**Metrics:** `plv`, `wpli`, `coh`
**Bands:** `theta`, `alpha`, `beta`, `gamma`

#### Battery/Status OSC Addresses

| Address Pattern | Example | Value Range | Trigger |
|-----------------|---------|-------------|---------|
| `/neiry/status/<id>/battery` | `/neiry/status/df3461/battery` | 0.0 – 100.0 | On change |
| `/neiry/status/<id>/connected` | `/neiry/status/df3461/connected` | 0.0 or 1.0 | On change |

### 3.5 OSC Data Flow

```
┌─────────────────────┐
│ lsl-bandpower-osc.py│──OSC──► udp://127.0.0.1:7002
│ lsl-intersync-osc.py│──OSC──► udp://127.0.0.1:7002
│   osc-battery.ts    │──OSC──► udp://127.0.0.1:7002
└─────────────────────┘
                              │
                              ▼
                    ┌─────────────────┐
                    │  osc-splitter.py│ (optional)
                    │   port 7002     │
                    └─────────────────┘
                              │
              ┌───────────────┼───────────────┐
              ▼               ▼               ▼
        ┌──────────┐   ┌──────────┐   ┌──────────┐
        │port 7000 │   │port 7003 │   │port ...  │
        │(bridge)  │   │   (TD)   │   │(other)   │
        └──────────┘   └──────────┘   └──────────┘
```

**Important:** UDP ports cannot be shared. Only one process can bind to a port. Use `osc-splitter.py` to fan out to multiple consumers.

---

## 4. Complete Pipeline

### 4.1 Real Device Mode

**Prerequisites:**
- Headband Pro powered on and paired
- webbluetooth/SimpleBLE available (Node.js)
- Python dependencies: `pylsl`, `pythonosc`, `numpy`, `scipy`, `websockets`

**Terminal 1 — CLI (BLE → LSL + CSV):**
```bash
cd apps/cli
npx tsx src/core/index.ts --auto --max-devices 2 --duration 0
```

**Terminal 2 — OSC Splitter (optional, for multiple consumers):**
```bash
python apps/cli/src/tools/development/osc-splitter.py --listen-port 7002 --forward 127.0.0.1:7000 127.0.0.1:7003
```

**Terminal 3 — Band Power (LSL → OSC):**
```bash
python apps/cli/src/legacy/lsl-bandpower-osc.py --osc-port 7002
```

**Terminal 4 — Inter-Sync (LSL → OSC, needs ≥2 devices):**
```bash
python apps/cli/src/legacy/lsl-intersync-osc.py --osc-port 7002
```

**Terminal 5 — OSC Bridge (OSC → WebSocket, for web visualizer):**
```bash
python apps/visualizer/src/osc-bridge.py --osc-port 7000 --ws-port 8080
```

**Terminal 6 — HTTP Server (serves visualizer):**
```bash
cd apps/visualizer && python -m http.server 3000
```

### 4.2 Simulator Mode

Test the full pipeline without real hardware:

```bash
# One command starts everything
python scripts/pipeline-launcher.py --mode sim --devices 3
```

Or manually:

```bash
# Terminal 1 — Fake EEG streams
python apps/visualizer/src/lsl-simulator.py

# Terminal 2 — Band power
python apps/cli/src/legacy/lsl-bandpower-osc.py --osc-port 7002

# Terminal 3 — Inter-sync
python apps/cli/src/legacy/lsl-intersync-osc.py --osc-port 7002

# Terminal 4 — OSC Bridge
python apps/visualizer/src/osc-bridge.py --osc-port 7002 --ws-port 8080

# Terminal 5 — HTTP Server
cd apps/visualizer && python -m http.server 3000
```

Then open: http://localhost:3000

### 4.3 Port Map

| Port | Protocol | Component | Direction |
|------|----------|-----------|-----------|
| LSL auto | LSL | `lsl-bridge.py` outlets | OUT |
| 7002 | OSC UDP | Default OSC output port | OUT |
| 7002 | OSC UDP | `osc-splitter.py` listen | IN |
| 7000 | OSC UDP | `osc-bridge.py` listen (via splitter) | IN |
| 7003 | OSC UDP | TouchDesigner (via splitter) | IN |
| 8080 | WebSocket | `osc-bridge.py` WS server | IN/OUT |
| 3000 | HTTP | Python HTTP server | IN |

---

## 5. TouchDesigner Integration

### 5.1 Quick Start

The fastest way to get Neiry data into TouchDesigner:

**Option A: OSC In CHOP (recommended for band powers)**
- Receives processed features at 10-30 Hz
- No coding required
- Works out of the box

**Option B: Python CHOP + pylsl (for raw EEG)**
- Receives raw 250 Hz EEG directly
- Requires `pylsl` in TD's Python environment
- More flexible but needs setup

### 5.2 OSC In CHOP

1. Add an **OSC In CHOP** to your network
2. Set parameters:
   - `Network Port` = `7003` (or `7002` if no splitter)
   - `Address Scope` = `/neiry/*` (optional filter)
3. The CHOP will dynamically create channels as OSC messages arrive

**Expected channels (example for 2 devices):**
```
neiry_df3461_theta
neiry_df3461_alpha
neiry_df3461_beta
neiry_df3461_gamma
neiry_a1b2c3_theta
neiry_a1b2c3_alpha
neiry_a1b2c3_beta
neiry_a1b2c3_gamma
neiry_all_theta
neiry_all_alpha
neiry_all_beta
neiry_all_gamma
```

### 5.3 OSC Splitter Setup

Since UDP ports cannot be shared, use the splitter when running both the web visualizer and TouchDesigner:

```bash
# Splitter receives on 7002, forwards to 7000 (bridge) and 7003 (TD)
python apps/cli/src/tools/development/osc-splitter.py --listen-port 7002 --forward 127.0.0.1:7000 127.0.0.1:7003
```

**Architecture with splitter:**
```
lsl-bandpower-osc.py ──► 7002 (splitter) ──┬──► 7000 (osc-bridge → WebSocket)
                                            └──► 7003 (TouchDesigner OSC In)
```

### 5.4 Python CHOP (LSL Direct)

For raw EEG at 250 Hz, bypass OSC entirely:

1. Add a **Python CHOP** to your network
2. Install `pylsl` in TouchDesigner's Python environment:
   ```python
   # In TD's Textport or external Python
   import subprocess
   subprocess.check_call(['python', '-m', 'pip', 'install', 'pylsl'])
   ```
3. Use this script in the Python CHOP:

```python
# Python CHOP script for direct LSL input
from pylsl import StreamInlet, resolve_streams

# Run once on start
def onStart():
    streams = resolve_streams()
    # Find Neiry streams
    neiry_streams = [s for s in streams if 'neiry' in s.name().lower() or s.type() == 'EEG']
    if neiry_streams:
        op.store('inlet', StreamInlet(neiry_streams[0]))
        op.store('channels', neiry_streams[0].channel_count())
    else:
        op.store('channels', 4)

# Run every cook
def cook(scriptOP):
    inlet = op.fetch('inlet')
    if inlet is None:
        return
    
    samples, timestamps = inlet.pull_chunk()
    if not samples:
        return
    
    n_ch = op.fetch('channels', 4)
    for ch in range(n_ch):
        chan = scriptOP.appendChan(f'ch{ch}')
        chan.vals = [s[ch] for s in samples]
```

### 5.5 Channel Naming in TD

**OSC In CHOP** creates channel names by replacing `/` with `_` and removing the leading slash:

| OSC Address | TD Channel Name |
|-------------|-----------------|
| `/neiry/df3461/alpha` | `neiry_df3461_alpha` |
| `/neiry/all/beta` | `neiry_all_beta` |
| `/neiry/sync/df3461_a1b2c3/wpli/alpha` | `neiry_sync_df3461_a1b2c3_wpli_alpha` |
| `/neiry/status/df3461/battery` | `neiry_status_df3461_battery` |

Use **Select CHOP** with patterns like `neiry_*_alpha` to select specific bands across all devices.

---

## 6. Configuration & Tuning

### 6.1 Band Power Parameters

```bash
python apps/cli/src/legacy/lsl-bandpower-osc.py \
  --osc-host 127.0.0.1 \
  --osc-port 7002 \
  --bands theta alpha beta gamma \
  --window 4.0 \          # FFT window in seconds (default: 4.0)
  --norm-window 300 \     # Normalization history length (default: 300)
  --ema 0.3 \             # EMA smoothing [0-1] (default: 0.3)
  --rate 30.0 \           # OSC send rate in Hz (default: 30)
  --lsl-timeout 5.0       # Stream discovery timeout (default: 5.0)
```

**Tuning tips:**
- Lower `--window` → faster response, more noise
- Higher `--window` → smoother, more latency
- Lower `--ema` → more smoothing
- Higher `--rate` → more frequent updates (but same underlying window)

### 6.2 Inter-Sync Parameters

```bash
python apps/cli/src/legacy/lsl-intersync-osc.py \
  --osc-host 127.0.0.1 \
  --osc-port 7002 \
  --metrics wpli plv coh \
  --bands alpha beta \
  --window 4.0 \          # Analysis window (default: 4.0)
  --rate 10.0 \           # OSC send rate in Hz (default: 10)
  --raw                   # Send non-normalized values
```

**Metrics explained:**
- `wpli` — weighted Phase Lag Index (robust to volume conduction, **recommended**)
- `plv` — Phase Locking Value (sensitive to zero-lag coupling)
- `coh` — Magnitude-squared Coherence (amplitude + phase)

### 6.3 OSC Ports

Default port assignments (after audit fix):

| Purpose | Port | Notes |
|---------|------|-------|
| OSC output (all senders) | 7002 | Unified default |
| OSC bridge input | 7000 | When using splitter |
| TouchDesigner input | 7003 | When using splitter |
| WebSocket | 8080 | For browser visualizer |
| HTTP server | 3000 | Serves visualizer files |

To change ports, update all components consistently:
```bash
# Sender
python apps/cli/src/legacy/lsl-bandpower-osc.py --osc-port 7005

# Splitter
python apps/cli/src/tools/development/osc-splitter.py --listen-port 7005 --forward 127.0.0.1:7006 127.0.0.1:7007

# Bridge
python apps/visualizer/src/osc-bridge.py --osc-port 7006

# TouchDesigner OSC In CHOP: Network Port = 7007
```

---

## 7. Troubleshooting

| Symptom | Cause | Solution |
|---------|-------|----------|
| "No LSL streams found" | CLI not streaming | Start CLI first, verify BLE connection |
| "Address already in use" | Port occupied | Kill existing processes or use different port |
| TD shows no channels | No OSC messages yet | Wait for first message; check OSC In CHOP is active |
| TD channels disappear | OSC sender stopped | Check that bandpower/intersync scripts are running |
| Values are all 0 | Buffer not full yet | Band power needs 4 seconds of data to fill window |
| Values spike to 1.0 and stay | Normalization history | Normal — first max becomes reference; wait for more data |
| Web visualizer shows nothing | Bridge not receiving | Check splitter forwards to correct port |
| Battery not updating | Device not connected | Check BLE connection; battery only sends on change |
| High CPU usage | Too many processes | Reduce `--rate`, increase `--window`, or use fewer bands |

**Check what's listening on ports:**
```bash
# Windows
netstat -ano | findstr :7002

# Kill process by PID
taskkill /PID <pid> /F
```

**Verify OSC messages are flowing:**
```bash
# Simple UDP listener (PowerShell)
$udp = New-Object System.Net.Sockets.UdpClient(7002)
$remote = $null
while ($true) {
    $bytes = $udp.Receive([ref]$remote)
    $text = [System.Text.Encoding]::UTF8.GetString($bytes)
    Write-Host "From $($remote.Address):$($remote.Port) -> $($text.Substring(0,[Math]::Min(50,$text.Length)))..."
}
```

---

## 8. Appendix: File Index

### LSL-Related Files

| # | File | Path | Description | Status |
|---|------|------|-------------|--------|
| 1 | `lsl-bridge.py` | `apps/cli/src/legacy/` | JSON stdin → pylsl StreamOutlet | ⚠️ Legacy |
| 2 | `lsl-bridge-with-dsp.py` | `apps/cli/src/core/` | JSON stdin → pylsl with optional DSP | ✅ Active |
| 3 | `lsl-exporter.ts` | `apps/cli/src/core/` | TypeScript wrapper, spawns bridge | ✅ Active |
| 4 | `lsl-bandpower-osc.py` | `apps/cli/src/legacy/` | LSL inlet → FFT → OSC | ⚠️ Legacy |
| 5 | `lsl-intersync-osc.py` | `apps/cli/src/legacy/` | LSL inlet → sync metrics → OSC | ⚠️ Legacy |
| 6 | `lsl-simulator.py` | `apps/visualizer/src/` | Fake EEG LSL streams | ✅ Active |

### OSC-Related Files

| # | File | Path | Description | Status |
|---|------|------|-------------|--------|
| 1 | `osc-battery.ts` | `apps/cli/src/core/` | Raw UDP battery/status sender | ✅ Active |
| 2 | `osc-splitter.py` | `apps/cli/src/tools/development/` | UDP OSC 1→N forwarder | ✅ Active |
| 3 | `osc-bridge.py` | `apps/visualizer/src/` | OSC → WebSocket JSON bridge | ✅ Active |
| 4 | `demo-generator.py` | `apps/visualizer/src/` | Direct WebSocket demo data | ⚠️ Deprecated |

### Core Streaming Files

| # | File | Path | Description |
|---|------|------|-------------|
| 1 | `index.ts` | `apps/cli/src/core/` | Main CLI entry point |
| 2 | `eeg-collector.ts` | `apps/cli/src/core/` | CSV + LSL data collection |
| 3 | `device-manager.ts` | `apps/cli/src/core/` | BLE GATT operations |
| 4 | `connection-orchestrator.ts` | `apps/cli/src/core/` | Multi-device connection |
| 5 | `connection-watchdog.ts` | `apps/cli/src/core/` | Connection health monitoring |
| 6 | `process-manager.ts` | `apps/cli/src/core/` | Process lock and lifecycle |
| 7 | `pipeline-launcher.py` | `scripts/` | Unified pipeline launcher |

### Protocol / Types

| # | File | Path | Description |
|---|------|------|-------------|
| 1 | `protocol.ts` | `packages/neiry-ble-core/src/` | UUIDs, commands, constants |
| 2 | `parser.ts` | `packages/neiry-ble-core/src/` | BLE packet → EEG samples |
| 3 | `types.ts` | `packages/neiry-ble-core/src/` | TypeScript interfaces |
| 4 | `config.ts` | `packages/neiry-ble-core/src/` | Default configuration |

### Diagnostic / Development Tools

| # | File | Path | Description |
|---|------|------|-------------|
| 1 | `ble-discovery.ts` | `apps/cli/src/tools/development/` | BLE scanning and discovery |
| 2 | `packet-analyzer.ts` | `apps/cli/src/tools/development/` | BLE packet analysis |
| 3 | `signal-generator.py` | `apps/cli/src/tools/diagnostic/` | Synthetic signal generator |
| 4 | `stress-test.ts` | `apps/cli/src/tools/diagnostic/` | Connection stress test |
| 5 | `mode-explorer.ts` | `apps/cli/src/tools/diagnostic/` | BLE mode exploration |
| 6 | `raw-dump.ts` | `apps/cli/src/tools/diagnostic/` | Raw BLE data dump |

---

*Document version: 2026-04-25*
*Project: neiry-hyperscan-webapp*
*Structure: apps/cli/src/core/, apps/cli/src/tools/, apps/cli/src/legacy/*
