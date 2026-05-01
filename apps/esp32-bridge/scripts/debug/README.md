# esp32-bridge / scripts / debug

Disposable Python probes used during firmware bring-up. Each script targets a
single command (`scan.start`, `device.connect`, `bond.clear`, …), opens the
serial port directly, sends the command, and prints any JSONL events for a
short window.

Properties:

- Hardcoded `COM4`, `921600` baud, `DTR=true` (different from production
  `DTR=false`).
- Not invoked by any service or runbook.
- No CI coverage.

Use as reference / starting points only. Prefer the production bridge for
day-to-day work.