# Neiry Headband Pro — Device Profile

> **Version:** 1.1
> **Date:** 2026-04-25
> **Source:** Instruction manual (PDF) + Official website + Reverse engineering
> **Devices in lab:** S/N 821654, S/N 822058, S/N 822204, S/N 820976

---

## 1. Overview

The **Neiry Headband Pro** is a consumer-grade wireless EEG headband developed by Neiry (ООО «Нейри»), a Skolkovo resident biotech laboratory based in Moscow, Russia. It is designed for real-time brain activity monitoring, stress management, focus training, and sleep improvement through the companion **Mind Tracker** application.

### Key Capabilities
- 4-channel EEG acquisition at 250 Hz
- Dry spring-loaded (pogo pin) electrodes — no gel required
- Bluetooth 5.0 LE wireless data transmission
- Rechargeable lithium battery (~4 hours active use)
- Multi-modal: EEG + PPG (photoplethysmography) + IMU (accelerometer/gyroscope)

---

## 2. Physical Specifications

| Parameter | Value |
|-----------|-------|
| **Form factor** | Flexible silicone headband with adjustable fabric strap |
| **Housing material** | Flexible silicone (гибкий силиконовый корпус) |
| **Weight** | ~80 g (estimated) |
| **Dimensions** | Adjustable circumference, one-size-fits-most |
| **Color variants** | Black, White |
| **Ingress protection** | Not specified (avoid moisture ingress) |
| **Operating temperature** | +1°C to +40°C, relative humidity ≤80% |
| **Storage temperature** | +5°C to +40°C, relative humidity ≤80% |
| **Transport temperature** | -10°C to +50°C |

### Package Contents
1. Neiry Headband device
2. Foam electrode pads (поролоновые накладки на электроды) — multiple sets
3. USB charging cable (magnetic/pogo pin type)
4. Bluetooth adapter (USB dongle) — included in some packages
5. User manual

---

## 3. Electrode Placement

The headband uses **4 dry EEG electrodes** positioned according to the 10-20 system:

| Channel | Position | Location on headband |
|---------|----------|---------------------|
| Ch1 | **O1** | Left occipital |
| Ch2 | **T3** | Left temporal |
| Ch3 | **T4** | Right temporal |
| Ch4 | **O2** | Right occipital |

**Note:** Channel order in BLE packets is: O1, T3, T4, O2 (confirmed via reverse engineering).

### Electrode Details
- **Type:** Dry spring-loaded pogo pins (25 pins per electrode)
- **Reference electrode:** Shared/common electrode on the forehead ("FRONT" marking)
- **Ground:** Integrated into the reference electrode assembly
- **Impedance:** Not specified (typical dry electrode: 50-200 kΩ)

### Wearing Instructions
1. Place the headband so the "FRONT" marking is on the forehead
2. Ensure the reference electrode (общий электрод) contacts the forehead
3. Position temporal electrodes above the ears
4. Ensure occipital electrodes make contact at the back of the head
5. Adjust the fabric strap for snug but comfortable fit

---

## 4. Electrical Specifications

| Parameter | Value |
|-----------|-------|
| **Power supply** | Built-in rechargeable lithium battery |
| **Battery capacity** | Not specified (estimated 200-400 mAh) |
| **Charging** | USB cable to magnetic/pogo pin charging port |
| **Full charge time** | ≤ 4 hours |
| **Active use time** | ~4 hours (continuous EEG streaming) |
| **Standby time** | Not specified |
| **Charging indicator** | Red LED (solid = charging, blinking = low battery) |

---

## 5. EEG Specifications

| Parameter | Value |
|-----------|-------|
| **Number of channels** | 4 |
| **Sampling rate** | 250 Hz |
| **Resolution** | 24-bit (signed) per sample |
| **Input range** | ±2.4 V (reference voltage) |
| **Scaling factor** | `µV = raw × (2.4 / 8388607) × (1e6 / 16)` |
| **Effective LSB** | ~0.0179 µV |
| **Input noise** | Not specified (typical consumer EEG: 1-5 µV RMS) |
| **CMRR** | Not specified |
| **Bandwidth** | Not specified (typical: 0.5-50 Hz or 0.5-100 Hz) |

### Data Packet Format (Reverse Engineered)

```
Packet size: 108 bytes
Structure:
  [0-3]   Counter: uint32, little-endian
  [4-107] 8 frames × 13 bytes each

Each frame:
  [0]     Marker: 0x00
  [1-3]   Channel 1 (O1): signed 24-bit, little-endian
  [4-6]   Channel 2 (T3): signed 24-bit, little-endian
  [7-9]   Channel 3 (T4): signed 24-bit, little-endian
  [10-12] Channel 4 (O2): signed 24-bit, little-endian

Samples per packet: 8 frames × 4 channels = 32 samples
Packet rate: ~31 packets/second
Effective throughput: ~32 × 31 = ~992 samples/sec = ~250 Hz per channel
```

**⚠️ Critical:** Both counter and samples use **little-endian** format on device 822058, contradicting official documentation which states big-endian.

---

## 6. Bluetooth Specifications

| Parameter | Value |
|-----------|-------|
| **Bluetooth version** | 5.0 LE (Low Energy) |
| **Profile** | GATT (Generic Attribute Profile) |
| **Advertising name** | "Headband" or similar |
| **Pairing** | Required on first connection (Windows: Settings → Bluetooth) |
| **Range** | ~10 meters (typical BLE) |
| **Services** | Custom GATT service (UUID varies by firmware) |
| **Characteristics** | Write (commands), Notify (EEG data) |

### BLE Service Structure (Confirmed)

```
Service UUID: 7e400001-b534-f393-68a9-e50e24dcca95
  Characteristic 0x0018 (Battery/Status): 7e400002 — read, notify
    - Returns 4-byte status packets (battery level, etc.)
  Characteristic 0x001D (Commands): 7e400003 — write
    - Send startup commands (PowerDown, Idle, Settings, StartSignal)
  Characteristic 0x001F (EEG Data): 7e400004 — notify
    - Receive EEG data packets (108 bytes, 8 frames)
  Characteristic 0x0023 (MEMS): 7e400005 — notify
    - IMU data (100 bytes, 8 samples of accel + gyro)
  Characteristic 0x0027 (Unknown): 7e400007 — notify
  Characteristic 0x002B (Unknown): 7e400008 — notify
  Characteristic 0x0030 (Nordic DFU): 8ec90003 — write, indicate
```

---

## 7. LED Indicator States

| LED State | Meaning |
|-----------|---------|
| **Off** | Device powered off or fully discharged |
| **Green — blinking 4×/sec** | Pairing mode (сопряжение) |
| **Green — blinking 1×/sec** | Connected to PC/app |
| **Green — solid** | EEG recording active |
| **Red — blinking 1×/2 sec** | Charging in progress |
| **Red — solid** | Charging complete |
| **Red — rapid blinking** | Low battery warning |

### Mode Transitions
1. **Power on:** Press and hold triangular power button for ~2 seconds
2. **Enter pairing:** Hold power button for ~5 seconds until LED blinks green rapidly
3. **Connect to PC:** Pair via Windows Bluetooth settings, then connect via app
4. **Start recording:** App sends start command → LED turns solid green
5. **Power off:** Hold power button for ~2 seconds

---

## 8. Startup Command Sequence

The following command sequence must be sent to start EEG streaming:

```
1. PowerDown  → 0x01
2. Idle       → 0x02
3. Settings   → 0x08 0x01 0x03 0x01 0x03 0x01 0x03 0x01 0x03 0x01 0x01 0x01 0x01 0x01
4. StartSignal→ 0x03
```

Each command is sent as a single byte (or byte array for Settings) to the write characteristic (handle 0x001D).

**Timing:**
- PowerDown → Idle: 1200 ms
- Idle → Settings: 50 ms
- Settings → StartSignal: 50 ms

---

## 9. Multi-Modal Sensors

### PPG (Photoplethysmography)
- **Purpose:** Heart rate / pulse oximetry
- **Location:** Forehead area (near reference electrode)
- **LEDs:** Red + IR (infrared) — observed during reverse engineering
- **Status:** LED activation works via SDK (`clCCardio_Create() + start()`), but **not yet reproducible via CLI/webbluetooth**
- **Data characteristic:** Handle 0x001F (UUID 7e400004) — notify

### IMU (Inertial Measurement Unit)
- **Purpose:** Head movement / position tracking
- **Components:** 3-axis accelerometer + 3-axis gyroscope
- **Status:** ✅ Data format decoded
- **Data characteristic:** Handle 0x0023 (UUID 7e400005) — notify
- **Packet format:** 100 bytes = 4-byte LE counter + 8×12-byte samples
- **Sample structure:** 3× int16 LE (accel X/Y/Z) + 3× int16 LE (gyro X/Y/Z)
- **Sample rate:** 250 Hz (8 samples per packet = ~31.25 packets/sec)

---

## 10. Software Ecosystem

### Official Applications
| Platform | App Name | Features |
|----------|----------|----------|
| Windows | Mind Tracker | EEG visualization, focus training, stress management |
| macOS | Mind Tracker | Same as Windows |
| Android | Mind Tracker | Mobile EEG monitoring |
| iOS | Mind Tracker | Mobile EEG monitoring |

### Third-Party / Lab Tools
| Tool | Platform | Purpose |
|------|----------|---------|
| **neiry-hyperscan-cli** | Node.js (Windows/Linux) | Low-level BLE EEG acquisition |
| **hotswap.py** | Python (OrangePi + Windows) | Multi-adapter BLE device manager |
| **bleak** | Python (cross-platform) | BLE scanning and connection |

---

## 11. Device Registry (Lab Inventory)

| S/N | MAC Address | Color | Status | Location |
|-----|-------------|-------|--------|----------|
| 820976 | C3:D3:02:0E:6A:A8 | — | ✅ Validated | Lab |
| 821654 | C0:33:3E:E4:E5:1C | Black | ✅ Validated | Lab |
| 822058 | FC:E3:27:DF:34:61 | White | ✅ Validated | Lab |
| 822204 | C1:CE:E2:E5:3B:A8 | — | ✅ Validated | Lab |

---

## 12. Troubleshooting

| Symptom | Cause | Solution |
|---------|-------|----------|
| Device not found in scan | Not in pairing mode | Hold power button 5s until green blinks rapidly |
| 0 services after connect | Not paired with Windows / paired elsewhere | Pair via Settings → Bluetooth → Add device; or remove old bonding |
| No EEG data | Wrong startup sequence | Send PowerDown → Idle → Settings → StartSignal |
| Garbled data | Wrong endianness | Use **little-endian** for counter and samples |
| Connection drops | Low battery | Charge device (red LED = charging) |
| Poor signal quality | Bad electrode contact | Adjust headband, ensure hair doesn't block electrodes |
| Missing electrode pads | Worn out | Replace foam pads (included in package) |
| Synchronous reconnects (multi-device) | BLE stack conflict / aggressive watchdog | Increase watchdog timeout; use separate adapters |

---

## 13. Safety & Compliance

- **Certification:** Not specified (likely CE/FCC for Bluetooth device)
- **Warranty:** 12 months from purchase
- **Storage warranty:** 6 months from manufacture
- **Contraindications:** Not for medical diagnosis; consumer wellness device only
- **Warnings:**
  - Do not allow moisture inside the device
  - Clean electrodes with damp alcohol wipes only
  - Do not disassemble
  - Do not use with pacemakers or other implanted devices without medical consultation

---

## 14. Manufacturer Information

| Field | Value |
|-------|-------|
| **Company** | ООО «Нейри» (LLC "Neiry") |
| **Status** | Skolkovo resident |
| **Address** | Бакунинская ул., дом 73 стр 2, Москва, 105082 |
| **Website** | https://neiry.ru |
| **Support** | Technical support via website / QR code on box |

---

## 15. References

1. Neiry Headband Instruction Manual (PDF, Russian)
2. Neiry Official Website: https://neiry.ru
3. Neiry Technologies Page: https://neiry.ru/en/tech
4. Mind Tracker App: https://neiry.ru/mt-for-neiry-ai
5. BioRxiv Preprint — Resting-state EEG with Neiry Headband (2023)
6. Reverse engineering notes — `neiry-hyperscan-webapp` project
7. Protocol constants: `packages/neiry-ble-core/src/protocol.ts`
8. Packet parser: `packages/neiry-ble-core/src/parser.ts`

---

*Document version: 1.1 (2026-04-25)*
*Protocol package: packages/neiry-ble-core/src/*
