# BrainBit vs Neiry Protocol Comparison
# Format: field | Neiry | BrainBit | match? | notes
# Updated: 2026-04-25

## BLE Layer
| Field | Neiry | BrainBit | Match? |
|-------|-------|----------|--------|
| Service UUID | 7e400001-b534-f393-68a9-e50e24dcca95 | 6e400001-b5a3-f393-e0a9-e50e24dcca9e | ❌ DIFFERENT |
| TX Char UUID | 7e400002-b534-f393-68a9-e50e24dcca95 | 6e400002-b5a3-f393-e0a9-e50e24dcca9e | ❌ DIFFERENT |
| RX Char UUID | 7e400003-b534-f393-68a9-e50e24dcca95 | 6e400003-b5a3-f393-e0a9-e50e24dcca9e | ❌ DIFFERENT |
| UUID base | Nordic UART (0000xxxx-...) | Nordic UART (0000xxxx-...) | ✅ SAME base |
| Company prefix | 7e40 vs 6e40 | - | ❌ Different vendor prefix |

## Packet Structure (Confirmed for Neiry)
| Field | Neiry | BrainBit | Match? | Notes |
|-------|-------|----------|--------|-------|
| Packet size | 108 bytes | ? | ? | 8 frames × 13 bytes |
| Header | 4-byte counter LE | ? | ? | `uint32 >> 3` |
| EEG samples | 4ch × 3 bytes | ? | ? | 250Hz, 24-bit signed LE |
| Resistance | 4× float32 LE | ? | ? | `valueKohm = raw / 1000.0` |
| MEMS | 8×12 bytes | ? | ? | accel XYZ + gyro XYZ, int16 LE |
| CRC/checksum | None observed | ? | ? | No CRC in 108-byte packets |

## Startup Sequence
| Step | Neiry | BrainBit | Match? |
|------|-------|----------|--------|
| Powerdown | 0x01, delay 1200ms | ? | ? |
| Idle | 0x02, delay 50ms | ? | ? |
| Settings | 14-byte packet | ? | ? |
| Start | 0x03 | ? | ? |
| Mode values | 0=Resist, 1=Signal, 2=Signal+Resist, 4=StartMEMS, 5=StopMEMS, 22=StartFPG, 23=StopFPG | ? | ? |

## Key Questions
1. Do BrainBit and Neiry share the same packet parser in SDK?
   - Check: CapsuleClient.dll exports — clCDevice for both types?
   - Action: Dump DLL exports, search for BrainBit-specific functions
2. Is the difference ONLY in UUIDs (marketing/branding)?
   - If YES → unified driver possible with UUID switch
   - If NO → separate parsers needed
3. Can we capture BrainBit traffic without owning device?
   - Option A: SDK simulator mode (SinWave=100, Noise=101)
   - Option B: Ask SDK support for protocol docs
   - Option C: Find BrainBit owner for remote capture

## Code Support

The `protocol.ts` already supports both via `getServiceUUID()` and `getCharacteristicUUIDs()`:
```typescript
export function getServiceUUID(deviceName: string): string {
  return deviceName.includes('Headphone') ? GATT_SERVICE_HEADPHONE : GATT_SERVICE_HEADBAND;
}
```

BrainBit would need similar detection in `detectDeviceType()`:
```typescript
export function detectDeviceType(name: string): DeviceType {
  const n = name.toLowerCase();
  if (n.includes('headphone')) return 'headphone';
  if (n.includes('flex')) return 'brainbit_flex';
  if (n.includes('brainbit')) return 'brainbit';  // <-- add this
  if (n.includes('headband')) return 'headband_pro';
  return 'unknown';
}
```

## Test Plan (when BrainBit available)
```
1. Run capsule_sdk_diagnose.py with DeviceType.BrainBit
2. Compare: connection time, modes, channels, sample rates
3. Capture raw BLE packets with --verbose
4. Compare packet structure byte-by-byte
5. Test: can Neiry startup sequence work on BrainBit?
```

## Files to Check
- `CapsuleClientPython/DeviceType.py` — BrainBit = 6
- `CapsuleClientPython/Device.py` — modes same for all types?
- `packages/neiry-ble-core/src/protocol.ts` — our code
- `docs/protocols/PROTOCOL_v2.md` — full protocol docs

---

*Updated: 2026-04-25*
