# ESP32 ↔ Headband connection forensics (lab session)

**Date:** 2026-05-05  
**Purpose:** Execute the plan «железо + трассировка» (no edits to ADR/plan files). Compare host MAC policy era vs observable BLE behavior on-table.

## Stage 0 — Single ESP, COM ↔ registry

- **Profile:** `var/temp/esp32-modules-forensics-e1-only.json` (E1 only, `targetMacs` empty → `ESP32_FLEET_STANDBY` via orchestrator).
- **Fleet `/health`:** `moduleCount=1`, `efuseMac=3c:dc:75:85:e8:c4`, `registryLabel=E1`, `mismatch=false` (matches [docs/devices/esp32-edge-registry.json](../devices/esp32-edge-registry.json) for E1 / COM8).
- **Action:** `POST /command` `bond.clear` on `18777` → HTTP 202.

## Stage 1 — Bleak vs `runtime.jsonl` (labels 4–8)

| Label | Registry MAC | Bleak `--expect-colors 4,5,6,7,8` (22 s) | ESP `scan.result` (latest E1 log sample) |
|-------|--------------|------------------------------------------|-------------------------------------------|
| 4 | `c0:33:3e:e4:e5:1c` | Seen (expect pass) | Yes, `name=Headband`, `addrType=1` |
| 5 | `c1:b9:9b:4e:88:70` | Seen | Yes |
| 6 | `d3:78:f1:2d:93:bd` | Seen | Yes |
| 7 | `d3:a1:df:fd:ec:98` | **Not seen** (script used mfg serial decode) | **Yes** in `var/logs/esp32-bridge/E1/run_2026-05-05T20-26-42-746Z/runtime.jsonl` |
| 8 | `c6:82:ae:cb:63:26` | Seen | Yes |

**Interpretation:** For label **7**, `scan-and-register-devices.py` reported missing because it keys off **manufacturer data** presence in the 22 s window, not raw scan visibility. The ESP path uses **Local Name** containing `Headband` ([`app_main.c`](../../apps/esp32-firmware/main/app_main.c) `BLE_GAP_EVENT_DISC`). Do not treat `EXPECT-FAIL` for one label as «ESP does not see device» without checking `runtime.jsonl`.

## Stage 2 — Golden path: one ESP, one MAC

- **Profile:** `var/temp/esp32-modules-forensics-e1-one-mac-h6.json` (`d3:78:f1:2d:93:bd` only).
- **Result:** `/health` `connected=1`, `packets` increasing.
- **Log chain** (`run_2026-05-05T20-28-37-823Z/runtime.jsonl`): `scan.result` → `device.connected` → `diag.state` `encrypted` → `stream.packet` (no `CONNECT_DEFERRED` in the successful path for this run).

## Stage 3 — Scale: two MACs one ESP, then two ESPs

### 3a Two MACs, one ESP

- **Profile:** `var/temp/esp32-modules-forensics-e1-two-mac.json` (H4 + H6).
- **Result (~115 s):** `connected=2`, `discovered=5`, LSL Neiry EEG streams **2** (via [audit/scripts/count-neiry-lsl-streams.py](../../audit/scripts/count-neiry-lsl-streams.py)).

### 3b Two ESPs, partition 4–8

- **Profile:** `var/temp/esp32-modules-2edges-4-8.json` (E1: 4,5,6 — E2: 7,8).
- **Passive wait ~4 min:** `sumConn=0` on both modules (discovered=5 each, no packets).
- **After `bond.clear` on E1+E2 + staggered `device.connect` for all five MACs:** `E1 connected=2`, `E2 connected=0`.

**Interpretation:** Multi-bridge + partition regresses to **E2 not completing GAP/stream** in this session while **E1 still attaches multiple devices**. This aligns with earlier `CONNECT_DEFERRED` / scan skew on E2 in archived logs, not with «MAC removed from firmware» (see [ADR-001](../architecture/adr/ADR-001-host-mac-policy.md)).

## Stage 4 — nRF Connect / sniffer (operator)

Not run in automation. **If** PC and ESP disagree on visibility or MAC:

1. nRF Connect: record **Complete Local Name** and **address type** for each headset in pairing vs normal.
2. Confirm whether pairing mode drops the `Headband` substring from ADV (would block firmware `strstr(name, "Headband")` path).

## Conclusions

1. **Host MAC policy** does not explain single-device failure: one ESP + one MAC shows a clean connect/stream chain.
2. **Bleak «expect»** and **ESP `scan.result`** measure different things (mfg block vs name filter); use both or `runtime.jsonl` for disputes.
3. **Multi-ESP partition** remains the high-risk layer: validate E2 alone (single-MAC profile on COM5) before reopening full fleet.
4. Optional code/firmware follow-ups (separate PRs): relaxed ADV name filter for lab builds; E2-only RSSI/conn logs.

## Artifacts

- Profiles: `var/temp/esp32-modules-forensics-*.json`, `var/temp/esp32-modules-2edges-4-8.json`
- Logs: `var/logs/esp32-bridge/E1/run_2026-05-05T20-28-37-823Z/`, `run_2026-05-05T20-26-42-746Z/`
