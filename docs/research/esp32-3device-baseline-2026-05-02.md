# ESP32-C5 3-Device Streaming Baseline

> **Historical baseline:** branch/commit fixed at measurement time. For current measurements and open issues see [`esp32-multi-device-pipeline.md`](esp32-multi-device-pipeline.md).

**Date:** 2026-05-02  
**Branch:** `refactor/firmware-modular`  
**Firmware commit base:** `08820db` (non-blocking security init + modularization)  
**Test duration:** ~675 seconds (11+ minutes)

---

## Devices Under Test

| Label | MAC | Serial | Role |
|-------|-----|--------|------|
| 4 | `c0:33:3e:e4:e5:1c` | 821654 | Previously bonded; auto-reconnected after flash |
| 5 | `c1:b9:9b:4e:88:70` | 822222 | Newly bonded to ESP32 |
| 6 | `d3:78:f1:2d:93:bd` | 822273 | Newly bonded to ESP32 |

Device 7 (`d3:a1:df:fd:ec:98`, S/N 822096) was registered in codebase during this session but not included in the 3-device test.

---

## Configuration

### Firmware (`apps/esp32-firmware/main/app_main.c`)

```c
static const char *KNOWN_MACS[] = {
    "c0:33:3e:e4:e5:1c",
    "c1:b9:9b:4e:88:70",
    "d3:78:f1:2d:93:bd",
};
```

- `MAX_DEVICES`: 3
- Non-blocking security init: **enabled** (deferred `ble_gap_security_initiate` via `security_initiate_due_us`)
- Startup FSM: `startup_fsm_tick()` per session
- PHY: default 1M (2M PHY + DLE reverted)

### Bridge (`scripts/esp32-bridge-start.ps1`)

```powershell
-TargetMacs "c0:33:3e:e4:e5:1c,c1:b9:9b:4e:88:70,d3:78:f1:2d:93:bd"
```

- Serial: COM4 @ 921600 baud
- Binary stream: enabled
- LSL outlets: `Neiry-e51c`, `Neiry-8870`, `Neiry-93bd`

---

## Results

### Connection Stability

All 3 devices connected successfully after firmware flash and bridge restart. Auto-bonding (pairing mode) worked for devices 5 and 6 without manual `hotswap.py pair` intervention.

### EEG Streaming Metrics (Full Session)

| Device | Packets | Duration | Seq Drops | Avg Gap | Max Gap |
|--------|---------|----------|-----------|---------|---------|
| 4 (c0:33) | 21,063 | 673.1 s | **0** | 32.0 ms | 298.7 ms |
| 5 (c1:b9) | 21,154 | 675.5 s | **0** | 31.9 ms | 358.2 ms |
| 6 (d3:78) | 21,122 | 674.5 s | **0** | 31.9 ms | 358.2 ms |

**Key:**
- **Zero sequence drops** across all devices — no lost packets.
- **Average gap ~32 ms** — exactly matches theoretical packet rate (8 frames × 4ms = 32ms).
- **Max gap 300–360 ms** — occasional large jitter, but data arrives intact.

### LSL Validation (10-second snapshot)

| Stream | Samples/10s | Effective Rate |
|--------|-------------|----------------|
| Neiry-e51c | 2,520 | **252.0 Hz** |
| Neiry-8870 | 2,528 | **252.8 Hz** |
| Neiry-93bd | 2,520 | **252.0 Hz** |

Target: 250 Hz. All streams within tolerance.

### Startup Alerts (All Recovered Automatically)

| Alert Code | Count | Notes |
|------------|-------|-------|
| `CONNECT_DEFERRED` | 9 | Expected: waiting for scan result before connect |
| `CONNECT_ATTEMPT_ADDR_TYPE` | 4 | Expected: addrType=1 (random) for connect |
| `CONNECT_FAILED rc=9` | 1 | Device 6 first connect attempt failed; recovered on retry |
| `MTU_EXCHANGE_START_FAILED rc=2` | 3 | Connection dropped during MTU exchange; recovered |

No alerts after `startup-sequence completed` for all 3 sessions.

---

## Observations

1. **Gap pattern:** Packets arrive in back-to-back bursts (min gap ~1.2 ms) with ~32 ms average spacing. Occasional spikes to 300–360 ms suggest BLE connection interval jitter under multi-device load.

2. **No data loss:** Despite large max gaps, sequence numbers are perfectly continuous. The jitter is temporal, not a drop.

3. **Bonding persistence:** Device 4 retained bonding across firmware reflash (NVS preserved). Devices 5 and 6 bonded automatically during first connect.

4. **LED indication:** Bridge reported aggregate `streaming` state; firmware rainbow mode would activate if implemented (all 3 streaming).

---

## Known Limitations

- **Timing jitter:** 300+ ms max gap may affect real-time analyses sensitive to inter-sample interval variance.
- **Connection interval:** Not manually tuned. Current params are NimBLE defaults negotiated with Headband Pro.
- **Per-device conn params override:** Not yet implemented. See `docs/research/esp32-multi-device-pipeline.md` for open issues.

---

## Next Steps

- [ ] Investigate conn-param-override to reduce max gap (target: <100 ms).
- [ ] 5-minute+ endurance test to verify stability over longer durations.
- [ ] Test with devices 4+5+7 or 5+6+7 to verify MAC flexibility.
- [ ] Profile ESP32 CPU load during 3-device streaming.

---

*Documented: 2026-05-02. Firmware build: `neiry_esp32_ble_bridge.bin` @ 0xb7a20 bytes, 28% free.*
