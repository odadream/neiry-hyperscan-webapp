# Device Profiles

Hardware / firmware reference for the devices the project integrates with.

- [headband-pro.md](headband-pro.md) — Neiry Headband Pro: physical layout, BLE characteristics, EEG packet format.
- [esp32-c5-devkitc-1-v1.2.md](esp32-c5-devkitc-1-v1.2.md) — ESP32-C5-DevKitC-1 v1.2: pinout, USB Serial/JTAG behaviour, build/flash notes specific to this board.
- [esp32-edge-registry.json](esp32-edge-registry.json) — lab registry of ESP32 BLE bridges keyed by EFUSE MAC; runbook in [`../ops/esp32-edge-registry.md`](../ops/esp32-edge-registry.md).

For the canonical build environment (IDF version, toolchain, COM port), see [../ops/esp32-environment-source-of-truth.md](../ops/esp32-environment-source-of-truth.md).
For the auto-discovery protocol that resolves Headband serial numbers from BLE adverts, see [../protocols/ble-device-discovery.md](../protocols/ble-device-discovery.md).