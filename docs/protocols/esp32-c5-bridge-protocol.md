# ESP32-C5 Bridge Protocol (JSONL over Serial)

## Transport

- Physical: USB CDC (Serial)
- Framing: 1 JSON object per line (`\n`)
- Encoding: UTF-8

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
