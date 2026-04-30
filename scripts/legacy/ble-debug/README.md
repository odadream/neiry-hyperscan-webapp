# BLE Debug Scripts (Legacy)

Ad-hoc scripts used during ESP32/headband troubleshooting on Windows.

- `cleanup_esp.py` - sends `bond.clear`, `device.disconnect`, `scan.stop` over ESP32 serial JSONL.
- `remove_ble_device.ps1` - resolves a specific BLE device by address in WinRT APIs.
- `remove_ble_device2.ps1` - unpairs all discovered `*Headband*` devices via WinRT.
- `test_bleak_*` - standalone Bleak probes (handles, MTU, notify, full startup sequence).

These scripts are kept for diagnostics history and should not be used in normal production flow.
