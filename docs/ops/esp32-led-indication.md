# ESP32-C5 BLE Bridge LED Indication

This document defines onboard RGB LED behavior for `apps/esp32-firmware` on
`ESP32-C5-DevKitC-1 v1.2` (GPIO27, WS2812-compatible).

## Goals

- Give immediate visual feedback without opening terminal logs
- Keep night-lab brightness low (reduced luminance profile)
- Map LED states to bridge lifecycle and diagnostic events

## Brightness Profile

The firmware uses a low-brightness scale (RGB 0..255):

- Idle/connectivity states: ~2..6
- Active streaming pulse peak: 10
- Error blink peak: 10

This is intentionally dim compared to default development patterns.

Global brightness is additionally controlled by:

- `LED_BRIGHTNESS_SCALE_PERCENT` in `apps/esp32-firmware/main/app_main.c`
- Current default: `25` (%)

## State Map

| Firmware state | LED pattern | RGB (approx) | Meaning |
|---|---|---|---|
| `waiting` | Solid blue | `(0,0,4)` | Firmware booted, waiting for commands |
| `scanning` | Slow blink amber | `(6,3,0)` on/off | BLE scan in progress |
| `found` | Short cyan blink burst | `(0,5,5)` burst | Headband advertisement detected |
| `connected` | Solid green | `(0,6,0)` | BLE connected and GATT ready path active |
| `streaming` | Soft green pulse | `(0,10,0)` / `(0,2,0)` | EEG stream running |
| `error` | Red blink | `(10,0,0)` on/off | Recoverable error or timeout condition |

`diag.state` with `state: "error"` includes `reason` — the firmware sets it to one of:

- `connect-failed` — GAP connect rejected (wrong/random address, out of range, bonding, etc.)
- `connect-start-failed` — `ble_gap_connect` could not start
- `startup-sequence-failed` — GATT startup writes failed before streaming
- `stream-silence-timeout` — no EEG notifications for ~4s while stream was supposed to be on

## Event Correlation

LED changes are synchronized with diagnostic events emitted over serial JSONL:

- `diag.state` reports state transitions (`waiting`, `scanning`, `found`, `connected`, `streaming`, `error`)
- `diag.alert` indicates failures/timeouts
- `diag.recovery` indicates automatic recovery actions

Use LED for quick triage and JSONL events for root-cause analysis.

## Notes

- `found` is intentionally transient and returns to `scanning` if no connection follows.
- If you need brighter output for daylight demos, tune RGB constants in
  `apps/esp32-firmware/main/app_main.c` in `update_led_pattern()`.
