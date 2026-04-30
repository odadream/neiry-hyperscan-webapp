# ESP32-C5 Bridge Protocol (Mixed JSONL + Binary over Serial)

## Transport

- Physical: USB CDC (Serial)
- Baud: 921600
- Framing: **Mixed mode**
  - JSONL events: 1 JSON object per line (`\n`), UTF-8
  - Binary stream packets: fixed 112-byte frames, raw bytes
- DTR/RTS: must be asserted on Windows for TX path to flow (`set({ dtr: true, rts: true })`)

## Command envelope (Node -> ESP32)

```json
{
  "id": "1714310000-a1b2c3d4",
  "type": "device.connect",
  "deviceMac": "fc:e3:27:df:34:61",
  "payload": {}
}
```

### Command types

- `scan.start`
- `scan.stop`
- `device.connect`
- `device.disconnect`
- `stream.start`
- `stream.stop`
- `ping`
- `diag.snapshot`
- `bond.clear`
- `config.binary` — toggle binary stream mode (`payload.enabled: boolean`)

## Event envelope (ESP32 -> Node)

```json
{
  "type": "stream.packet",
  "ts": "2026-04-28T12:44:10.250Z",
  "deviceMac": "fc:e3:27:df:34:61",
  "payload": {
    "sequence": 424242,
    "sampleRate": 250,
    "channels": [1420, 1398, 1410, 1433],
    "battery": 82
  }
}
```

### Event types

- `bridge.ready`
- `scan.result`
- `device.connected`
- `device.disconnected`
- `stream.packet`
- `error`
- `pong`
- `diag.tick`
- `diag.alert`
- `diag.recovery`
- `diag.state`
- `diag.command`

## Binary Stream Packet Format (v1.0)

Sent by firmware when `binary_stream_enabled == true` (activated via `config.binary`).

```
[0]      0xAA                 — magic byte
[1..6]   MAC (6 bytes)        — little-endian raw MAC
[7..10]  sequence (uint32 LE)
[11..14] timestamp_ms (uint32 LE)
[15..110] frames (96 bytes)   — 8 frames × 4 channels × 3 bytes int24 LE
[111]    checksum             — XOR of bytes 0..110
```

**Total size:** 112 bytes (vs ~450 bytes JSONL). **Reduction: 4×.**

### int24 LE encoding

Per channel sample:
```c
pkt[offset]   = val & 0xFF;
pkt[offset+1] = (val >> 8) & 0xFF;
pkt[offset+2] = (val >> 16) & 0xFF;
```

Node.js parser:
```js
const raw = buf.readIntLE(offset, 3);
```

## Error event payload

```json
{
  "type": "error",
  "ts": "2026-04-28T12:45:01.000Z",
  "payload": {
    "code": "BLE_CONNECT_TIMEOUT",
    "message": "connect timeout after 8000ms",
    "retryable": true
  }
}
```

## Reliability requirements

- ESP32 must send `bridge.ready` after boot and serial init.
- Node treats malformed JSON lines as transport errors.
- Commands are idempotent where possible (`scan.start`, `stream.start`).
- Recommended: ack extension in v0.2 (`ack` event with command `id`).

## Soft Start/Stop Lifecycle (v0.2 operational)

### Startup sequence (host-side)
1. Open serial port.
2. Wait for firmware event `bridge.ready` (timeout fallback allowed).
3. Send desired-state bootstrap commands:
   - `scan.start`
   - `ping`
4. Continue periodic supervision loop (`ping`, conditional `scan.start`).

### Shutdown sequence (host-side)
1. Stop periodic command loop.
2. For each connected device:
   - `stream.stop`
   - `device.disconnect`
3. Send `scan.stop`.
4. Wait short drain window (~400 ms).
5. Close serial port.

### Port arbitration rule
- `idf.py flash` and `idf.py monitor` require exclusive COM access.
- `esp32-bridge` must release serial via shutdown sequence before firmware operations.
- `idf.py monitor` must remain disabled (`ESP32_RUN_IDF_MONITOR=0`) when bridge needs active COM ownership.
