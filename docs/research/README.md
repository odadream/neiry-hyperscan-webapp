# Research Index

Curated research and investigation notes for BLE / ESP32 / gateway reliability work.
Older handoffs that have been folded into a current document live under [archive/](archive/).

## Current

- [esp32-multi-device-pipeline.md](esp32-multi-device-pipeline.md) — consolidated source of truth for the ESP32-C5 multi-device EEG relay (firmware + bridge), with fix timeline, validation results, open issues, and reproduction recipes.
- [esp32-sdk-cli-baseline-2026-04-29.md](esp32-sdk-cli-baseline-2026-04-29.md) — three-way baseline comparison of SDK vs CLI vs ESP32 pipeline against a fixed Headband Pro.
- [ble-seamless-handover.md](ble-seamless-handover.md) — research notes on bond portability and seamless adapter handover (Windows / Linux / ESP32). Implementation deferred.

## Archive

Historical handoffs and audits superseded by the current notes. Kept for traceability of decisions and root-cause analyses.

### ESP32 multi-device handoffs

- [archive/esp32-multi-device-audit-2026-04-29.md](archive/esp32-multi-device-audit-2026-04-29.md) — original multi-device readiness audit (NimBLE limits, single-device global state, optimisation roadmap).
- [archive/esp32-multi-device-handoff-2026-04-30.md](archive/esp32-multi-device-handoff-2026-04-30.md) — handoff after P0.2 + P1.3 (binary protocol, 3-device validation).
- [archive/esp32-multi-device-relay-update-2026-04-30.md](archive/esp32-multi-device-relay-update-2026-04-30.md) — P0 connection-interval execution log and binary checksum blocker.
- [archive/esp32-conn-param-override-fix-2026-04-30.md](archive/esp32-conn-param-override-fix-2026-04-30.md) — root-cause analysis of the peripheral conn-param override + retry implementation.
- [archive/retrospective-esp32-bridge-fixes-2026-05-01.md](archive/retrospective-esp32-bridge-fixes-2026-05-01.md) — bridge multi-device fixes (parser infinite loop, DTR/RTS, multi-connect scheduling).

### System-wide snapshots

- [archive/status-report-2026-04-25.md](archive/status-report-2026-04-25.md) — system status report from the `restructure/monorepo` era (CLI v1.1.0).
- [archive/device-diagnostics-2026-04-25.md](archive/device-diagnostics-2026-04-25.md) — Capsule SDK vs custom BLE validation across 4 Headband Pro units.