# ESP32-C5-DevKitC-1 v1.2 - Device Profile

> **Version:** 1.0  
> **Date:** 2026-04-28  
> **Source:** Espressif official user guide + live probe from local board (`esptool.py`)

---

## 1. Overview

The **ESP32-C5-DevKitC-1 v1.2** is an entry-level Espressif development board built around
the **ESP32-C5-WROOM-1(U)** module family. It is used in this project as a USB-connected BLE
gateway/controller candidate for Neiry HeadBand Pro acquisition pipelines.

### Key capabilities
- Dual-band Wi-Fi 6 (2.4 GHz + 5 GHz)
- Bluetooth LE 5.x
- IEEE 802.15.4 (Zigbee/Thread capable hardware)
- Native USB 2.0 Full-Speed on the ESP32-C5
- USB-to-UART bridge for flashing and serial logging

---

## 2. Board-Level Hardware

| Parameter | Value |
|-----------|-------|
| Board name | ESP32-C5-DevKitC-1 |
| Hardware revision | v1.2 |
| Form factor | DevKitC with dual 1x16 pin headers (J1/J3) |
| Dimensions | 51.8 x 25.5 mm |
| Main module | ESP32-C5-WROOM-1(U) |
| On-board antenna | PCB antenna (module dependent) |
| Buttons | `BOOT` + `RST` |
| LEDs | 3.3 V power LED + addressable RGB LED (GPIO27) |
| Current measurement | J5 jumper/header |

---

## 3. MCU and Compute

| Parameter | Value |
|-----------|-------|
| SoC | ESP32-C5 |
| CPU | 32-bit RISC-V, single high-performance core up to 240 MHz |
| LP core | 32-bit low-power RISC-V core |
| ROM (SoC) | 320 KB (per Espressif docs) |
| SRAM (SoC) | 384 KB (per Espressif docs) |
| Crystal (observed) | 48 MHz |
| Chip revision (observed) | v1.0 |
| eFuse block revision (observed) | v0.2 |

---

## 4. Wireless and Protocol Support

| Radio/Protocol | Support |
|----------------|---------|
| Wi-Fi | 802.11ax (Wi-Fi 6), 2.4/5 GHz |
| BLE | Bluetooth LE 5.x |
| 802.15.4 | Zigbee / Thread capable |

---

## 5. USB and Serial Interfaces

| Interface | Purpose | Notes |
|-----------|---------|-------|
| ESP32-C5 USB Type-C | Native USB to SoC | USB 2.0 Full-Speed (12 Mbps), flashing, JTAG, USB comms |
| USB-to-UART Type-C | Bridge serial port | Up to ~3 Mbps bridge speed |
| UART pins (J3 TX/RX) | External serial wiring | U0TXD/U0RXD routed to headers |

---

## 6. Power

| Parameter | Value |
|-----------|-------|
| Primary input | 5V from either USB Type-C port |
| Alternate input | 5V/GND headers |
| Direct rail input | 3V3/GND headers |
| Regulator | On-board 5V to 3.3V DC/DC |
| Measurement path | J5 jumper allows module current measurement |

---

## 7. Header and Pin Notes (v1.2)

- Two 16-pin headers: `J1` and `J3`
- Most GPIOs are broken out (except flash SPI bus lines reserved by design)
- Notable exposed pins: `GPIO0..10`, `GPIO11/12 (UART)`, `GPIO13/14 (USB_D-/D+)`,
  `GPIO23/24/25/26/27/28`, power rails and grounds
- For v1.2 boards with PW number >= `PW-2025-04-0446`, J1/J3 mapping updates apply
  (per official v1.2 guide)

---

## 8. Live Lab Probe (This Exact Board)

Data captured during flash session (`idf.py flash`, COM4):

| Field | Observed value |
|-------|----------------|
| COM port | `COM4` |
| Chip | `ESP32-C5 (revision v1.0)` |
| Features string | `Wi-Fi 6 (dual-band), BT 5 (LE), IEEE802.15.4, Single Core + LP Core, 240MHz` |
| Crystal | `48MHz` |
| USB mode | `USB-Serial/JTAG` |
| Base MAC | `3c:dc:75:82:1d:fc` |
| Reported flash size | `2MB` |
| Flash operation | Successful (`bootloader + app + partition table`) |

---

## 9. COM Port Locking Behavior (Operational Note)

- **Firmware image itself does not lock COM port persistently.**
- COM lock is held by host-side process that opens serial (examples: `idf.py monitor`,
  `esptool.py` during flash, `apps/esp32-bridge`, terminal monitors like PuTTY).
- During `flash`/`monitor`, exclusive handle on `COM4` is expected and normal.
- After flashing completes and process exits, `COM4` becomes available again.

---

## 10. Device Registry Entry (Lab Infrastructure)

| Device | Revision | Role | Status | Last verified |
|--------|----------|------|--------|---------------|
| ESP32-C5-DevKitC-1 | v1.2 | BLE bridge controller (USB) | ✅ Registered | 2026-04-28 |

---

## 11. References

1. [ESP32-C5-DevKitC-1 v1.2 User Guide](https://docs.espressif.com/projects/esp-dev-kits/en/latest/esp32c5/esp32-c5-devkitc-1/user_guide.html)
2. [ESP32-C5-DevKitC-1 Schematic v1.2 (PDF)](https://dl.espressif.com/dl/schematics/SCH_ESP32-C5-DevkitC-1_V1.2_20250211.pdf)
3. [ESP32-C5-DevKitC-1 PCB Layout v1.2 (PDF)](https://dl.espressif.com/dl/schematics/PCB_ESP32-C5-DevKitC-1_V1.2_20250211.pdf)
4. [ESP32-C5-DevKitC-1 Dimensions v1.2 (PDF)](https://dl.espressif.com/dl/schematics/Dimension_esp32-c5-devkitc-1_v1.2_20250509.pdf)
5. [ESP32-C5-WROOM-1/U Datasheet (PDF)](https://www.espressif.com/sites/default/files/documentation/esp32-c5-wroom-1_wroom-1u_datasheet_en.pdf)
