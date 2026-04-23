# Neiry Headband Pro — Device Profile

> **Version:** 1.0  
> **Date:** 2026-04-21  
> **Source:** Instruction manual (PDF) + Official website + Reverse engineering  
> **Devices in lab:** S/N 821654, S/N 822058, S/N 822204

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
| Ch1 | **T3** (or T5/A1 variant) | Left temporal |
| Ch2 | **T4** (or T6/A2 variant) | Right temporal |
| Ch3 | **O1** | Left occipital |
| Ch4 | **O2** | Right occipital |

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
| **Scaling factor** | `µV = raw × (2.4 / 8388607) × (1e6 / 6)` |
| **Effective LSB** | ~0.0477 µV |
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
  [1-3]   Channel 1: signed 24-bit, little-endian
  [4-6]   Channel 2: signed 24-bit, little-endian
  [7-9]   Channel 3: signed 24-bit, little-endian
  [10-12] Channel 4: signed 24-bit, little-endian

Samples per packet: 8 frames × 4 channels = 32 samples
Packet rate: ~31 packets/second
Effective throughput: ~32 × 31 = ~992 samples/sec = ~250 Hz per channel
```

---

## 6. Bluetooth Specifications

| Parameter | Value |
|-----------|-------|
| **Bluetooth version** | 5.0 LE (Low Energy) |
| **Profile** | GATT (Generic Attribute Profile) |
| **Advertising name** | "Neiry Headband" or similar |
| **Pairing** | Required on first connection (Windows: Settings → Bluetooth) |
| **Range** | ~10 meters (typical BLE) |
| **Services** | Custom GATT service (UUID varies by firmware) |
| **Characteristics** | Write (commands), Notify (EEG data) |

### BLE Service Structure (Observed)

```
Service UUID: 6e400001-b5a3-f393-e0a9-e50e24dcca9e (Nordic UART-like)
  Characteristic 1 (Write): 6e400002-b5a3-f393-e0a9-e50e24dcca9e
    - Send startup commands (PowerDown, Idle, Settings, StartSignal)
  Characteristic 2 (Notify): 6e400003-b5a3-f393-e0a9-e50e24dcca9e
    - Receive EEG data packets (108 bytes)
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
1. PowerDown  → 0x02 0x00 0x01 0x00 0x00
2. Idle       → 0x02 0x00 0x02 0x00 0x00
3. Settings   → 0x02 0x00 0x03 0x00 0x00
4. StartSignal→ 0x02 0x00 0x04 0x00 0x00
```

Each command is a 5-byte packet sent to the write characteristic.

---

## 9. Multi-Modal Sensors

### PPG (Photoplethysmography)
- **Purpose:** Heart rate / pulse oximetry
- **Location:** Forehead area (near reference electrode)
- **LEDs:** Red + IR (infrared) — observed during reverse engineering
- **Status:** Protocol not fully reverse engineered

### IMU (Inertial Measurement Unit)
- **Purpose:** Head movement / position tracking
- **Components:** 3-axis accelerometer + 3-axis gyroscope
- **Status:** Data may be embedded in EEG packets or separate stream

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
| **hotswap.py** | Python (OrangePi) | Multi-device BLE manager |
| **bleak** | Python (cross-platform) | BLE scanning and connection |

---

## 11. Device Registry (Lab Inventory)

| S/N | MAC Address | Color | Status | Location |
|-----|-------------|-------|--------|----------|
| 821654 | C0:33:3E:E4:E5:1C | Black | Available | Lab |
| 822058 | FC:E3:27:DF:34:61 | White | Active | OrangePi Zero 3 |
| 822204 | C1:CE:E2:E5:3B:A8 | New | Registered, unpaired | Lab |

---

## 12. Troubleshooting

| Symptom | Cause | Solution |
|---------|-------|----------|
| Device not found in scan | Not in pairing mode | Hold power button 5s until green blinks rapidly |
| 0 services after connect | Not paired with Windows | Pair via Settings → Bluetooth → Add device |
| No EEG data | Wrong startup sequence | Send PowerDown → Idle → Settings → StartSignal |
| Garbled data | Wrong endianness | Use little-endian for counter and samples |
| Connection drops | Low battery | Charge device (red LED = charging) |
| Poor signal quality | Bad electrode contact | Adjust headband, ensure hair doesn't block electrodes |
| Missing electrode pads | Worn out | Replace foam pads (included in package) |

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

---

*Document generated from manual pages, official sources, and reverse engineering observations. Specifications marked as "estimated" or "not specified" were not available in official documentation and are based on lab measurements or typical values for similar devices.*
