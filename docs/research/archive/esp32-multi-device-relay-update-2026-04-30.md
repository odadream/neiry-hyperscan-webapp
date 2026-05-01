# ESP32 Multi-Device Relay Update (2026-04-30, P0 execution)

## What was executed

1. Confirmed firmware contains requested P0/P1 logic in `apps/esp32-firmware/main/app_main.c`:
   - `ble_gap_update_params()` with low interval profile (`itvl_min=6`, `itvl_max=12`, `latency=0`, `supervision_timeout=100`).
   - Numeric `conn-updated` diagnostics (`itvl`, `latency`, `timeout`).
   - MTU diagnostic alerts (`MTU_EXCHANGE_START_FAILED`, `MTU_EXCHANGE_FAILED`).
2. Built firmware with pinned IDF 5.5 environment and flashed to `COM4`.
3. Fixed orchestrator compatibility with current esptool CLI:
   - `--after hard_reset` (was `hard-reset`)
   - `chip_id` (was `chip-id`)

## Validation results

## 2-device run

- Command:
  - `scripts/esp32-test-orchestrator.ps1 -Duration 30 -MaxDevices 2 -TargetMacs "c0:33:3e:e4:e5:1c,c1:b9:9b:4e:88:70" -SerialPort COM4`
- Run artifacts:
  - `var/logs/esp32-bridge/run_2026-04-30T16-56-52-896Z/summary.md`
  - `var/logs/esp32-bridge/run_2026-04-30T16-56-52-896Z/runtime.jsonl`
- Summary:
  - duration: `25.8s`
  - streamPackets: `122`
  - reconnects: `1`
  - alerts: `4`
  - overall gate: `PASS` (internal bridge summary)
- Observed blocker:
  - Massive `Binary packet checksum mismatch` errors in bridge log.
  - Validation script failed: `pylsl not installed`.

## 3-device run

- Command:
  - `scripts/esp32-test-orchestrator.ps1 -Duration 30 -MaxDevices 3 -TargetMacs "c0:33:3e:e4:e5:1c,c1:b9:9b:4e:88:70,d3:78:f1:2d:93:bd" -SerialPort COM4`
- Run artifacts:
  - `var/logs/esp32-bridge/run_2026-04-30T16-58-18-234Z/summary.md`
  - `var/logs/esp32-bridge/run_2026-04-30T16-58-18-234Z/runtime.jsonl`
- Summary:
  - duration: `35.8s`
  - streamPackets: `287`
  - reconnects: `2`
  - alerts: `12`
  - overall gate: `FAIL` (alerts limit exceeded)
- Packet distribution from runtime:
  - `c0:33:3e:e4:e5:1c`: `215 packets` (~6.0 pkt/s, ~48 Hz equiv with 8 frames/packet)
  - `c1:b9:9b:4e:88:70`: `72 packets` (~2.0 pkt/s, ~16 Hz equiv)
  - `d3:78:f1:2d:93:bd`: `0 packets observed`
- Observed blocker:
  - Persistent `Binary packet checksum mismatch` flood.
  - `pylsl` missing, so LSL validation step cannot pass in this environment.

## Key conclusion

P0 connection interval logic is present and flashed, but current validation is dominated by a new/active binary transport integrity issue (checksum mismatch), masking throughput conclusions. In current state, 3-device rate is far below baseline target and one target device did not produce stream packets in runtime.

## Immediate next actions

1. **P0.5 binary integrity recovery (highest priority):**
   - Verify packet framing assumptions in bridge binary parser vs firmware `BINARY_PACKET_SIZE=112`.
   - Check parser resync strategy on magic `0xAA` and mixed JSON/binary boundary handling.
   - Re-run in JSON mode only as control baseline to separate RF/conn-param effects from parser corruption.
2. **Environment fix for validation:**
   - Install `pylsl` in active Python used by orchestrator validation.
3. **Repeat 2-device then 3-device performance measurement** after binary integrity fix.

## Files changed in this execution

- `apps/esp32-firmware/main/app_main.c` (pre-existing local changes validated, built, flashed)
- `scripts/esp32-test-orchestrator.ps1` (esptool argument compatibility fix)
- `apps/esp32-bridge/src/transport/serial-transport.ts` (binary parser resync and JSON guard hardening)

## Extra parser hardening applied later

After the initial update, additional binary transport work was executed:

1. Binary resync logic in bridge parser:
   - on invalid packet at `0xAA` start, shift by 1 byte (do not skip full `112` bytes).
2. JSON guard:
   - treat JSON only when prefix is `{\"` (avoid accepting random binary bytes that happen to start with `{`).
3. Trimmed JSON input before parse and removed noisy transport debug `console.log`.

Result:
- `Binary packet checksum mismatch` flood was replaced by fewer `Invalid JSON` bursts in mixed traffic.
- Final stabilization test was blocked by `COM4` port contention/unavailability in the current host state, so end-to-end throughput re-validation still pending.

