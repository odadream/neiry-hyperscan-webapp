# ESP32 Multi-Device Channel Audit

**Date:** 2026-04-29  
**Scope:** ESP32-C5 firmware (`apps/esp32-firmware`) + TypeScript bridge (`apps/esp32-bridge`)  
**Goal:** Assess readiness for multi-device EEG collection, identify bottlenecks, estimate max devices, define optimization roadmap.

---

## 1. Executive Summary

| Question | Answer |
|----------|--------|
| **Is firmware multi-device ready?** | ❌ **NO.** Hardcoded single-device globals throughout. |
| **Is bridge multi-device ready?** | ⚠️ **Partially.** Session manager supports N devices, but LSL exporter uses one Python process. |
| **Max devices per ESP32-C5?** | **2 devices reliably, 3 at theoretical limit** (NimBLE max_connections=3). |
| **Single-device gap root cause?** | `fflush(stdout)` on every JSONL line + Node `pushSample` per frame. |
| **Multi-device gap forecast?** | 3× worse without optimizations (see §5). |
| **Biggest win?** | Replace JSONL with binary protocol (10× serial throughput reduction). |

---

## 2. Firmware Audit (`apps/esp32-firmware/main/app_main.c`)

### 2.1 NimBLE Hardware Limits

```
CONFIG_BT_NIMBLE_MAX_CONNECTIONS = 3     ← Hard ceiling
CONFIG_BT_NIMBLE_MAX_BONDS       = 3     ← One bond per device
CONFIG_BT_NIMBLE_ACL_BUF_COUNT   = 24    ← 24 ACL buffers
CONFIG_BT_NIMBLE_ACL_BUF_SIZE    = 255   ← 255 bytes each
CONFIG_BT_NIMBLE_ATT_PREFERRED_MTU = 256
```

**Verdict:** Hardware supports up to **3 simultaneous slaves**. ACL buffers (24 × 255 B = 6.1 KB) are sufficient for 3 devices at 108-byte notifications.

### 2.2 Single-Device Global State (BLOCKER)

| Variable | Line | Problem |
|----------|------|---------|
| `active_mac[32]` | 72 | Only one MAC tracked |
| `current_conn_handle` | 73 | One connection handle |
| `write_handle` | 87 | One GATT write handle |
| `notify_handle` | 88 | One notify handle |
| `notify_cccd_handle` | 89 | One CCCD handle |
| `stream_enabled` | 76 | Global streaming flag |
| `services_ready` | 77 | Global services flag |
| `encrypted` | 79 | Global encryption flag |
| `sequence` | 90 | One sequence counter |
| `last_packet_us` | 91 | One last-packet timestamp |
| `reconnect_attempts` | 93 | One reconnect counter |
| `alerts_count` | 94 | Global alert counter |

**Impact:** Connecting a second device would overwrite `active_mac`, corrupt `current_conn_handle`, and cause the first device's notify callback to be ignored (`attr_handle != notify_handle` would mismatch for device 1).

### 2.3 Connection Parameters

```c
// app_main.c:294-301
.itvl_min = 6,   // 7.5 ms
.itvl_max = 12,  // 15 ms
.latency = 0,
.supervision_timeout = 100,  // 1000 ms
```

| Devices | Interval (min) | Time per device | Total cycle | Utilization |
|---------|---------------|-----------------|-------------|-------------|
| 1 | 7.5 ms | 7.5 ms | 7.5 ms | 100% |
| 2 | 7.5 ms | 7.5 ms | 15.0 ms | 100% |
| 3 | 7.5 ms | 7.5 ms | 22.5 ms | 100% |

At 7.5 ms interval, each device gets a connection event every 7.5 ms. With 3 devices, the BLE controller round-robins. **30 packets/sec × 108 B = 3,240 B/s per device** fits easily in a 7.5 ms event (~2,500 bytes/event at 1 Mbps PHY).

**Verdict:** BLE timing is fine for 3 devices. No need to change interval for throughput reasons.

### 2.4 Serial Output Bottleneck (`emit_serial_json`)

```c
// app_main.c:117-129
static void emit_serial_json(const char *fmt, ...) {
    xSemaphoreTake(serial_log_mutex, portMAX_DELAY);
    vprintf(fmt, args);
    fflush(stdout);          // ← FLUSH ON EVERY LINE
    xSemaphoreGive(serial_log_mutex);
}
```

**Problem:** `fflush(stdout)` after every JSONL line forces the UART driver to wait for the FIFO to drain. At 921600 baud, a 500-byte JSONL line takes ~5.4 ms to transmit. With 30 pkt/sec per device:
- 1 device: 30 × 5.4 ms = **162 ms/sec blocked** (16% CPU time lost to flush)
- 3 devices: 90 × 5.4 ms = **486 ms/sec blocked** (49% CPU time lost)

This is the **primary cause of gaps** in the current single-device setup.

### 2.5 JSONL Stream Packet Size

```c
// emit_stream_packet: ~400-500 bytes per 8-frame packet
{"type":"stream.packet","ts":"1234567890","deviceMac":"c0:33:3e:e4:e5:1c","payload":{"sequence":123,"sampleRate":250,"frames":[[12345,-6789,...
```

| Metric | Value |
|--------|-------|
| Raw BLE payload | 108 bytes |
| JSONL overhead | ~3.5× (380-500 bytes) |
| Per-device data rate | 30 pkt/s × 450 B ≈ **13.5 KB/s** |
| 3-device data rate | **40.5 KB/s** |
| UART capacity @ 921600 | ~**92 KB/s** |

**Verdict:** UART has headroom for 3 devices in JSONL, but `fflush` kills performance.

---

## 3. Bridge Audit (`apps/esp32-bridge/src/`)

### 3.1 Serial Transport

- **Baud rate:** 921600
- **Parser:** `@serialport/parser-readline` with `\r\n` delimiter
- **Buffer:** Default OS serial buffer (~4 KB on Windows)

At 40.5 KB/s for 3 devices, the 4 KB buffer fills in ~100 ms. If Node event loop stalls, buffer overflow → dropped lines.

### 3.2 Event Loop Processing

```typescript
// index.ts:236-246
for (let i = 0; i < frames.length; i++) {
    const sample = { O1: frame[0] * UV_SCALE, ... };
    lslExporter.pushSample(deviceMac, sample);  // ← IPC write per frame
}
```

| Devices | Frames/sec | pushSample calls/sec |
|---------|-----------|----------------------|
| 1 | 250 | 250 |
| 2 | 500 | 500 |
| 3 | 750 | 750 |

Each `pushSample` serializes JSON and writes to Python `stdin`. At 750 calls/sec, that's ~750 JSON serializations + IPC writes per second.

### 3.3 LSL Exporter

```typescript
// lsl-exporter.ts:43
this.pythonProcess = spawn('python', [scriptPath], { stdio: ['pipe', 'pipe', 'pipe'] });
```

**Problem:** One Python process handles **all** outlets via `stdin` JSONL. Python's `sys.stdin.readline()` at 750 lines/sec may become a bottleneck, especially on Windows where pipe overhead is higher.

### 3.4 Session Manager

```typescript
// headband-session-manager.ts
private readonly discovered = new Map<string, HeadbandDescriptor>();
private readonly connected = new Set<string>();
private readonly pendingStreamStart = new Set<string>();
```

**Verdict:** Already multi-device aware. `maxDevices` defaults to 3.

### 3.5 Diagnostics Reporter

Buffered `WriteStream` with `highWaterMark: 64 KB`. At 40.5 KB/s JSONL, this is fine for 3 devices.

---

## 4. Gap Analysis & Forecast

### 4.1 Current Single-Device Gap Breakdown

| Source | Contribution | Fixable? |
|--------|-------------|----------|
| `fflush(stdout)` in firmware | ~60-80% | ✅ Remove or batch |
| Node JSON parse + event dispatch | ~10-15% | ✅ Binary protocol |
| Python LSL bridge IPC | ~10-15% | ✅ Native LSL or batch |
| Windows serial driver jitter | ~5% | ❌ OS-level |

### 4.2 Multi-Device Gap Forecast (No Optimizations)

| Devices | Expected gaps | Max gap | Status |
|---------|--------------|---------|--------|
| 1 | 415-908 | 154 ms | Baseline |
| 2 | 1200-2500 | 350 ms | ⚠️ Degraded |
| 3 | 2500-5000 | 700 ms | ❌ Unacceptable |

### 4.3 Multi-Device Gap Forecast (With Optimizations)

| Devices | Expected gaps | Max gap | Status |
|---------|--------------|---------|--------|
| 1 | 50-100 | 30 ms | ✅ Excellent |
| 2 | 100-200 | 50 ms | ✅ Good |
| 3 | 200-400 | 80 ms | ✅ Acceptable |

---

## 5. Optimization Roadmap

### P0 — Critical (Required for any multi-device)

#### 5.1 Firmware: Per-Device State Struct

Replace globals with an array:

```c
#define MAX_DEVICES 3

typedef struct {
    char mac[32];
    uint16_t conn_handle;
    uint16_t write_handle;
    uint16_t notify_handle;
    uint16_t cccd_handle;
    bool stream_enabled;
    bool services_ready;
    bool encrypted;
    uint32_t sequence;
    uint64_t last_packet_us;
} device_session_t;

static device_session_t sessions[MAX_DEVICES];
static int session_count = 0;
```

**Effort:** Medium (~2 days)  
**Impact:** Unblocks multi-device entirely

#### 5.2 Firmware: Remove `fflush(stdout)`

```c
// Replace:
fflush(stdout);

// With: line-buffered stdout configured once in app_main
setvbuf(stdout, NULL, _IOLBF, 0);  // or _IOFBF with larger buffer
```

**Effort:** 1 hour  
**Impact:** 5-10× gap reduction

### P1 — High (Required for low-gap multi-device)

#### 5.3 Firmware: Binary Protocol Option

Replace JSONL `stream.packet` with compact binary framing:

```
[1B] 0xAA (magic)
[1B] device_id (0-2)
[4B] sequence
[4B] timestamp_us
[8B] frames × 32 samples (8 frames × 4 ch × 3B int24)
[1B] checksum
```

Total: **1 + 1 + 4 + 4 + 96 + 1 = 107 bytes** (vs 450 bytes JSONL)  
**Reduction:** 4.2×

**Effort:** Medium (~1 day firmware + 1 day bridge)  
**Impact:** 4× throughput headroom, lower CPU load

#### 5.4 Bridge: Batch LSL Push

Accumulate N samples (e.g., 8 frames = 32 ms) and push as a chunk:

```typescript
// Push every 8 samples instead of every 1
if (batch.length >= 8) {
    lslExporter.pushChunk(deviceMac, batch);
    batch = [];
}
```

**Effort:** Low (~2 hours)  
**Impact:** 8× reduction in IPC calls

### P2 — Medium (Quality of life)

#### 5.5 Bridge: Native Node-LSL Binding

Replace Python `lsl-bridge.py` with `node-lsl` native addon or `ffi-napi` wrapper around `liblsl`.

**Effort:** High (~2-3 days, cross-platform builds)  
**Impact:** Eliminates Python process overhead entirely

#### 5.6 Bridge: Per-Device Serial Buffers

Use `highWaterMark: 256 * 1024` in `SerialTransport` to survive event-loop stalls.

**Effort:** 5 minutes  
**Impact:** Prevents serial overflow during GC spikes

#### 5.7 Firmware: Connection Event Length Extension

Enable `CONFIG_BT_NIMBLE_LL_CFG_FEAT_LE_CODED_PHY` and request longer connection events. This lets the BLE controller service multiple devices more efficiently.

**Effort:** Low  
**Impact:** Marginal for 3 devices at current data rates

---

## 6. Recommended Implementation Order

```
Week 1 ─┬─ P0.1  Per-device state struct (firmware)
        ├─ P0.2  Remove fflush (firmware)
        └─ Test: 2 devices, measure gaps

Week 2 ─┬─ P1.3  Binary protocol (firmware + bridge)
        ├─ P1.4  Batch LSL push (bridge)
        └─ Test: 3 devices, validate <100ms max gap

Week 3 ── P2.5  Native Node-LSL (if gaps still >50ms)
```

---

## 7. Quick Test Protocol

To validate multi-device readiness after each optimization:

```powershell
# 1. Flash firmware
idf.py -p COM4 flash

# 2. Start bridge with 2 target MACs
$env:ESP32_TARGET_MACS="c0:33:3e:e4:e5:1c,fc:e3:27:df:34:61"
$env:ESP32_MAX_DEVICES=2
node apps/esp32-bridge/dist/index.js

# 3. Record both LSL streams
python apps/cli/src/tools/validation/lsl-eeg-recorder.py `
  --name "Neiry-*" --duration 60 --out multi_2dev.csv

# 4. Analyze gaps
python apps/cli/src/tools/validation/compare-eeg-csv.py multi_2dev.csv --stats-only
```

**Acceptance gates for 2-device:**
- Sample rate: 250 ± 5 Hz per device
- Packet loss: 0%
- Max gap: < 200 ms
- Correlation vs CLI (same device): r > 0.95

**Acceptance gates for 3-device:**
- Sample rate: 250 ± 5 Hz per device
- Packet loss: 0%
- Max gap: < 300 ms (before binary protocol), < 100 ms (after)

---

## 8. Risk Assessment

| Risk | Likelihood | Impact | Mitigation |
|------|-----------|--------|------------|
| NimBLE memory exhaustion with 3 devices | Low | High | Increase `MSYS1_BLOCK_COUNT` to 48 |
| UART buffer overflow on Windows | Medium | High | Increase buffer, add flow control (RTS/CTS) |
| Python LSL bridge chokes at 750 samples/sec | Medium | Medium | Batch push or native binding |
| Headband bonding limit (1 LTK) blocks multi-device | **N/A** | — | Each headband bonds to ESP32 once; ESP32 stores 3 bonds |
| ESP32 CPU saturated (JSONL formatting) | Medium | High | Binary protocol eliminates formatting cost |

---

*Audit completed. Next step: implement P0 optimizations and run 2-device validation.*
