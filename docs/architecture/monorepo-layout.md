# Monorepo layout

Single repository for stage-grade hyperscanning plus companion domains (perception, generated media, stage effects) under **one network and platform architecture**.

## Directory map

| Area | Path | Role |
|------|------|------|
| CLI application | `apps/cli/` | Main BLE acquisition + LSL/OSC pipeline |
| CLI core | `apps/cli/src/core/` | Production modules (NEVER import from tools/) |
| CLI tools | `apps/cli/src/tools/` | Standalone scripts, diagnostics, development helpers |
| CLI legacy | `apps/cli/src/legacy/` | Deprecated scripts (DO NOT import in new code) |
| Dashboard | `apps/dashboard/` | React web dashboard |
| Gateway | `apps/gateway/` | Gateway service |
| Visualizer | `apps/visualizer/` | Real-time WebGL visualizer |
| ESP32 firmware | `apps/esp32-firmware/` | ESP-IDF v5.5 project for the ESP32-C5 BLE central |
| ESP32 bridge | `apps/esp32-bridge/` | Node.js bridge from ESP32 serial to LSL/Gateway |
| ESP32 bridge helpers | `apps/esp32-bridge/scripts/` | Python helpers (`serial-relay.py`, `debug/`) |
| Shared BLE library | `packages/neiry-ble-core/` | Cross-domain BLE protocol library |
| Shared contracts | `libs/contracts/` | Cross-domain messages and API shapes (schemas TBD) |
| Domain code | `libs/domains/<name>/` | Adapters and domain logic; no imports from sibling domains |
| Neiry SDK glue | `libs/domains/neiry/sdk-adapters/` | Vendor SDK wrappers |
| Ingress | `services/gateway/` | Device session ingress, reconnection, delivery |
| Coordination | `services/orchestration/` | Session policy and routing between domains (placeholder) |
| UIs | `apps/` | Operator and stage apps |
| Docs by domain | `docs/` | Documentation (ONLY here) |
| Architecture | `docs/architecture/` | System design, audit reports |
| Protocols | `docs/protocols/` | BLE, OSC, LSL protocol specs |
| Research | `docs/research/` | Investigation notes (current); `archive/` for superseded handoffs |
| Operations | `docs/ops/` | Runbooks and procedures |
| Devices | `docs/devices/` | Hardware / firmware device profiles |
| AI / RAG | `docs/ai/` | Runbooks and retrieval config (when introduced) |
| Venues | `docs/venues/` | Site-specific operational notes (when introduced) |
| Automation | `scripts/` | PowerShell, Python automation scripts |
| Runtime data | `var/` | EEG sessions, logs, captures, temp files (gitignored) |

## CLI Directory Rules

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

### `apps/esp32-firmware/` — ESP32-C5 BLE Central Firmware
- **What goes here**: ESP-IDF (v5.5) project for the ESP32-C5 dev kit
  acting as BLE central for up to 3 Headband Pro devices.
- **Entry point**: `main/app_main.c` (NimBLE central, per-device sessions, LED v2.0).
- **Build artifacts**: `build/` is gitignored.

### `apps/esp32-bridge/` — Node.js Bridge (ESP32 -> LSL/Gateway)
- **What goes here**: TypeScript service that reads JSONL + 112-byte binary
  EEG packets from the ESP32 over USB serial and republishes them as LSL
  outlets and Gateway WebSocket events.
- **Production source**: `src/` (compiled to `dist/`).
- **Python helpers**: `scripts/serial-relay.py` (production TCP-to-serial relay)
  and `scripts/debug/` (ad-hoc probes, not part of any test suite).

### `var/` — Runtime Data (gitignored)
- **Rule**: ALL runtime output goes here, NEVER in `src/` or root
- **Subdirectories**:
  - `var/data/` — EEG CSV sessions (`session_<timestamp>/`)
  - `var/logs/` — JSONL structured logs + markdown reports
  - `var/captures/` — BLE ETL captures, sniffer dumps
  - `var/temp/` — Temporary files, auto-cleaned

## Dependency rule

```mermaid
flowchart TB
  subgraph allowed [Allowed dependencies]
    domains[libs_domains_*]
    contracts[libs_contracts]
    platform[libs_platform future]
    services[services_*]
    domains --> contracts
    domains --> platform
    services --> contracts
    services --> domains
  end
  subgraph forbidden [Forbidden]
    d1[domain_A] --> d2[domain_B]
  end
```

- **Do not** import one `libs/domains/*` subtree from another sibling domain.
- **Do** integrate through `libs/contracts`, small shared `libs/platform` helpers (when introduced), and services (`gateway`, `orchestration`).

## Dataflow reference

High-level pipeline today: [system-dataflow.md](system-dataflow.md). Extend that diagram when perception, media, and effects services publish concrete events and consumers.

---

*Updated: 2026-04-25*
