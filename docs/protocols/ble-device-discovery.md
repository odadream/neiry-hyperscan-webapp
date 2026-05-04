# BLE Device Discovery & Serial Decoding

> Reverse-engineered from Neiry Headband Pro BLE advertisement data.
> Date: 2026-04-30

## Advertisement Format

Headband Pro broadcasts with **Local Name** = `"Headband"` and manufacturer-specific data.

### Manufacturer Data Structure

| Field | Bytes | Value | Description |
|-------|-------|-------|-------------|
| Company ID | 0-1 | `0xFF 0xFF` (65535) | Custom manufacturer ID |
| Header | 2-3 | `0x08 0x01` | Fixed prefix |
| Serial | 4-6 | `SS SS SS` | Factory serial number, **little-endian uint24** |
| Midfix | 7-10 | `0x0C 0x50 0x06 0x01` | Fixed mid-section |
| Suffix | 11 | `XX` | Appears to be a checksum or device-type suffix |

### Serial Number Decoding

```python
import struct

payload = manufacturer_data[65535]  # bytes
serial_bytes = payload[2:5] + b'\x00'
serial = struct.unpack('<I', serial_bytes)[0]
```

**Example:**
- Payload: `b'\x08\x01\x96\x89\x0cP\x06\x01u'`
- Serial bytes `[2:5]`: `\x96\x89\x0c`
- Little-endian uint32: `0x0C8996` = **821654**

### Verified Mappings

| MAC | Advertisement Payload | Serial | Label |
|-----|----------------------|--------|-------|
| `c0:33:3e:e4:e5:1c` | `\x08\x01\x96\x89\x0cP\x06\x01u` | 821654 | 4 |
| `c1:b9:9b:4e:88:70` | `\x08\x01\xce\x8b\x0cP\x06\x01;` | 822222 | 5 |
| `d3:78:f1:2d:93:bd` | `\x08\x01\x01\x8c\x0cP\x06\x01\x07` | 822273 | 6 |

## Usage

### Quick Scan

```bash
python scripts/scan-and-register-devices.py
```

### Auto-Register New Devices

```bash
# Scan and automatically add new devices to DEVICE_REGISTRY
python scripts/scan-and-register-devices.py --register

# Start labeling from a specific number
python scripts/scan-and-register-devices.py --register --label-start 7
```

### Interactive wizard (serial + label → BLE scan → registry)

На Windows после установки зависимостей (`bleak`):

```powershell
pwsh -NoProfile -File .\scripts\headset-lab-wizard.ps1
# или:
python scripts/scan-and-register-devices.py --wizard --wizard-timeout 12
```

## Comparison with SDK Method

| Method | Requires Pairing | Requires SDK/DLL | Speed | MAC Available |
|--------|-----------------|-------------------|-------|---------------|
| **BLE Advertisement** (new) | No | No | Instant | Yes |
| Capsule SDK scan | Yes | Yes | ~10s | No |
| `hotswap.py discover` | No | No | ~5s | Yes |

The advertisement method is **preferred for inventory** because it works even when devices are bonded to another adapter (as long as they are advertising).

## Implementation

See `scripts/scan-and-register-devices.py` for the reference implementation.
