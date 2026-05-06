# ESP32-C5 BLE Bridge LED Indication (v2.0)

This document defines onboard RGB LED behaviour for `apps/esp32-firmware` on
the `ESP32-C5-DevKitC-1 v1.2` (GPIO27, WS2812-compatible).

## Goals

- Give immediate visual feedback without opening terminal logs.
- Keep night-lab brightness low (reduced luminance profile).
- Map LED states to live multi-device session data, not a hard-coded sequence.

## How it works

The firmware calls `calculate_and_set_led_state()` every 50 ms. The state is
derived from per-device session data:

```
connected = count(sessions where conn_handle != NONE)
streaming = count(sessions where stream_enabled == true)
scanning  = scan_active flag
```

There are no hard-coded transitions: any change in `connected` / `streaming`
is reflected within one tick.

## Brightness

The firmware uses a low-brightness scale (RGB 0..255):

- Idle / connectivity states: ~2..6
- Active streaming pulse peak: 10
- Error blink peak: 10

Global brightness is multiplied by `LED_BRIGHTNESS_SCALE_PERCENT` in
`apps/esp32-firmware/main/app_main.c` (default `25`).

## Base States

| State | Color | Pattern | Meaning |
|-------|-------|---------|---------|
| IDLE | Dark blue | Solid dim | No sessions, waiting for commands |
| SCANNING | Orange | Pulse 500 ms | Scanning for devices |
| FOUND | Cyan | Fast pulse 150 ms | Device found, connecting now |
| CONNECTING | White | Pulse 300 ms | BLE handshake in progress |
| CONNECTED_1 | Green | Solid dim | 1 device connected, not streaming |
| CONNECTED_2 | Green | Slow pulse 1 s | 2 devices connected, not streaming |
| CONNECTED_3 | Green | Pulse 500 ms | 3 devices connected, not streaming |
| STREAMING_1 | Green | Pulse 600 ms | 1 device streaming EEG |
| STREAMING_2 | Green | Faster pulse 400 ms | 2 devices streaming EEG |
| STREAMING_3 | Rainbow | Smooth cycle 2 s | All 3 devices streaming |
| MIXED_SCAN_1 | Yellow-green | Pulse 600 ms | 1 streaming + scanning for more |
| MIXED_SCAN_2 | Yellow-green | Pulse 400 ms | 2 streaming + scanning for more |
| MIXED_CONN_1 | Amber | Pulse 600 ms | 1 streaming + 1 connected + scanning |
| ERROR | Red | Fast blink 300 ms | Error (connect/stream failed) |
| RECOVERING | Orange-red | Pulse 800 ms | Auto-reconnect in progress |

## Flash Events (transient overrides)

| Event | Color | Duration | Trigger |
|-------|-------|----------|---------|
| FOUND | White flash | 200 ms | Device discovered in scan |
| CONNECTED | Bright green flash | 300 ms | BLE connect successful |
| STREAMING | Very bright green flash | 300 ms | EEG stream started |
| DISCONNECTED | Red flash | 400 ms | Device disconnected |
| ERROR | Bright red flash | 500 ms | Connect/stream failure |
| RECOVERY | Orange flash | 400 ms | Auto-reconnect initiated |

## State Machine Logic (summary)

```
calculate_and_set_led_state() every 50 ms:
  connected = count(sessions with conn_handle != NONE)
  streaming = count(sessions with stream_enabled == true)

  if streaming == 3                 -> STREAMING_3 (rainbow)
  if streaming == 2:
      if scanning -> MIXED_SCAN_2
      else        -> STREAMING_2
  if streaming == 1:
      if connected > 1 -> MIXED_CONN_1
      else if scanning -> MIXED_SCAN_1
      else             -> STREAMING_1
  if connected == 3 -> CONNECTED_3
  if connected == 2 -> CONNECTED_2
  if connected == 1 -> CONNECTED_1
  if scanning && has_last_scan_addr -> FOUND
  if scanning -> SCANNING
  else        -> IDLE
```

## Multi-device example sequence

1. Boot -> dark blue (IDLE)
2. Connect command for device 4 -> orange pulse (SCANNING)
3. Found device 4 -> white flash + cyan pulse (FOUND)
4. Connected -> bright green flash + green solid (CONNECTED_1)
5. Stream started -> bright green flash + green pulse 600 ms (STREAMING_1)
6. Connect command for device 5 -> yellow-green pulse (MIXED_SCAN_1)
7. Found device 5 -> white flash
8. Device 5 connected + streaming -> green pulse 400 ms (STREAMING_2)
9. Connect command for device 6 -> yellow-green pulse 400 ms (MIXED_SCAN_2)
10. All 3 streaming -> rainbow cycle (STREAMING_3)

## Event correlation

LED changes are accompanied by structured JSONL events on the serial link:

- `diag.led.sys` — emitted **once per change** of the visible LED v2.0 base state
  (`idle`, `scanning`, `found`, `connected-1`…`connected-3`, `streaming-1`…`streaming-3`,
  `mixed-scan-1`, `mixed-scan-2`, `mixed-conn-1`, `error`, `recovering`). Payload
  includes `connected`, `streaming`, and `scanning` counts/flags so hosts can match
  the table above without guessing from the legacy phase model.
- `diag.state` — legacy phase transitions from host/GAP flow (`waiting`, `scanning`,
  `found`, `connecting`, `connected`, `streaming`, `error`, `recovering`); does **not**
  distinguish e.g. `streaming-1` vs `streaming-2` vs rainbow `streaming-3`.
- `diag.alert` — failures and timeouts (e.g.
  `MTU_EXCHANGE_FAILED`, `STARTUP_SEQUENCE_FAILED`, `STREAM_SILENCE`).
- `diag.recovery` — automatic recovery actions (e.g.
  `connect-deferred-retry`, `conn-params-retry`).

Use the LED for quick triage, the JSONL events for root-cause analysis.

## Notes

- `FOUND` is intentionally transient and returns to `SCANNING` if no
  connection follows.
- For brighter daylight demos, tune RGB constants in
  `update_led_pattern()` in `apps/esp32-firmware/main/app_main.c`.