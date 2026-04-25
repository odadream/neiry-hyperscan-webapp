# Plan: Neiry Hyperscan WebApp

# Format: phase|step|status|key_findings|blockers|next_action
# Status: [ ]todo [~]wip [x]done [!]blocked [?]deferred

## P1 Device Diagnostics

P1.1 SDK discovery+connect+stream test| [x] | 4 devices validated: 822058, 821654, 822204, 820976. 250Hz EEG, 4ch, Signal+Resist mode. |-|-
P1.2 BLE vs SDK cross-validation| [x] | All devices pass BLE validation. 0-services root cause: paired elsewhere. |-|-
P1.3 Device health scoring | [x] | 0-100 score. Battery, services, reliability tracked. | - | -
P1.4 Multi-device stress test| [x] | 3 devices × 20 min on Intel AX201. 822204 failed at 7 min (4% battery). 2 others: sync reconnects ~23s. |Need stable 3-device config|P2

## P2 Protocol Reverse Engineering

P2.1 Capture SDK→device traffic | [x] | ETW BTHPORT capture works without admin. HCI packets visible. | - | P2.2
P2.2 Document startup sequence | [x] | Powerdown(0x01,1200ms)→Idle(0x02,50ms)→Settings→Start(0x03). Mode 2=Signal+Resist. | - | P2.3
P2.3 Decode packet format | [x] | 108 bytes, 8 frames × 4 ch, little-endian. Counter uint32 LE >> 3. | - | P2.4
P2.4 Resistance packet format | [x] | 4× float32 LE values. `valueKohm = raw / 1000.0` | - | P2.5
P2.5 MEMS packet format | [x] | 100 bytes, 8 samples × (accel XYZ + gyro XYZ), int16 LE, 250 Hz | - | P2.6
P2.6 PPG/LED activation | [!] | SDK `clCCardio_Create()` turns LED on. CLI cannot replicate. ETW packet `0x004C` = Invalid Handle. | Unknown mechanism | P3
P2.7 BrainBit vs Neiry protocol diff | [?] | UUID prefix 7e40 vs 6e40. Same Nordic UART structure suspected. | No BrainBit device | P4

## P3 Multi-Device EEG Collection

P3.1 Sequential connect with delays | [x] | 2.5s inter-device. Retry on 0x85. | - | -
P3.2 Parallel streaming (2+ devices)| [x] | 2 devices stable. 3 devices = sync reconnects on single adapter. | BLE stack limit | P3.3
P3.3 CSV rotation + sync timestamps | [x] | Per-device CSV. Session dir in `var/data/`. | - | -
P3.4 Watchdog tuning | [~] | `watchdogTimeout` increased to 60s in config. Need test 2-devices × 20 min. | - | P3.5
P3.5 Graceful degradation | [x] | One device drops → others continue. Auto-reconnect per device. | - | P3.6
P3.6 Real-time webapp visualization | [ ] | WebSocket/Server-Sent Events from osc-bridge.py | Need frontend work | P5

## P4 Infrastructure

P4.1 HotSwap Protocol v2 | [x] | JSON state machine, SSH OrangePi, mutex owner. `switch`/`pair`/`acquire` commands. | - | -
P4.2 OrangePi sniffer tools | [x] | btmon capture, decode, SDK runner. ETW capture on Windows. | - | -
P4.3 Pipeline launcher | [x] | `scripts/pipeline-launcher.py` — unified start sim/real mode. | - | -
P4.4 Process manager | [x] | `--status`, `--kill-stale`, `--release` flags. | - | -
P4.5 Monorepo build system | [x] | `packages/neiry-ble-core` compiles. `apps/cli` runs. | - | -

## P5 WebApp / Visualization

P5.1 Web Bluetooth API in browser| [~] | GitHub Pages deployed. Needs Web Bluetooth integration. |Chrome/Edge only. Win10 BLE limit 7.|P5.2
P5.2 Real-time EEG chart | [ ] | Canvas/WebGL. 250Hz × 4ch. | - | P5.3
P5.3 Multi-device dashboard | [ ] | Device cards. Health scores. Battery. | - | P5.4
P5.4 Session recording + export | [ ] | CSV/EDF. Timestamp sync. | - | -

## P6 Production Hardening

P6.1 Auto-reconnect on disconnect | [x] | ConnectionWatchdog + ConnectionOrchestrator handle reconnect. | - | -
P6.2 BLE cache management (Windows) | [~] | `--release` sends GO_IDLE + disconnect. `--kill-stale` kills processes. | Adapter reset not automated | -
P6.3 Error recovery: 0-services| [x] | Root cause identified: paired elsewhere. Fix: hotswap switch or manual re-pair. |Powerdown→delay→retry.|-
P6.4 Cross-platform: macOS/Linux | [?] | OrangePi (Linux) works via bleak. macOS untested. | No Mac hardware | -
P6.5 SDK .NET interface | [!] | `CapsuleClient.dll` is .NET assembly. `ctypes` fails. Need `pythonnet`. | Low priority | -

## Deferred / Tickets

- **Adapter physical presence vs registry state**
  - `hotswap.py status` (and therefore Dashboard) lists 6 adapters, but only the built-in Intel is actually physically present/functional.
  - rtl54, rtl53, asus — Code 31 or physically unplugged, yet still appear in the adapter registry.
  - **Action needed:** Filter adapters by real USB/PCI presence (e.g., Windows `devcon`, `Get-PnpDevice`, or `hciconfig` on Linux) before reporting to the Dashboard.
  - **Impact:** Reduces noise in adapter list; makes "active only" filter actually useful.

---

*Updated: 2026-04-25*
*Next milestone: P3.4 — verify 2-device stability after watchdog tuning*
