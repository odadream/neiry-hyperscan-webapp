# esp32-bridge / scripts

Python helpers that ship alongside the Node.js bridge. These are NOT TypeScript
sources and are intentionally kept outside `src/`.

## Production helpers

- `serial-relay.py` — TCP-to-serial relay used as the production read path on
  Windows + ESP32-C5 USB Serial/JTAG, where Node.js `serialport` v13 receives
  zero bytes. Bridge connects via `tcp:127.0.0.1:5555`. See AGENTS.md
  ("Critical ESP32 Context") and `docs/research/esp32-multi-device-pipeline.md`.

  Usage:

  ```
  python apps/esp32-bridge/scripts/serial-relay.py COM4 5555
  ```

## Debug subfolder

`debug/` holds disposable Python probes used while diagnosing specific firmware
issues (one command per script, hardcoded MAC / port). They are not part of any
test suite and have no CI coverage. Keep here for reference; recreate as
needed.