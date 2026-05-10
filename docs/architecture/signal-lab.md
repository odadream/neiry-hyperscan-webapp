# Signal Lab — RSSI / Quality Optimization Tool

> Phase 3 of Concert Roadmap. Lives in Theater Tracker (`theater-tracker/web/signal-lab.*`).

## Purpose

Find optimal ESP32 / headset placement on stage by correlating:
- BLE signal strength (RSSI)
- Packet loss percentage
- Channel quality flags
- Physical distance to nearest ESP module

## Architecture

```
┌─────────────────────────────────────────────────────────────┐
│                        Signal Lab Page                        │
│  theater-tracker/web/signal-lab.html                         │
├─────────────────────────────────────────────────────────────┤
│  Gateway WS 8081 ──► td.frame.v1 ──► rssi/quality/packetLoss │
│  Tracker HTTP ─────► /api/objects ─► marker positions         │
│  Tracker HTTP ─────► /api/scene ───► stage bounds             │
├─────────────────────────────────────────────────────────────┤
│  Fusion Engine ──► deviceId ↔ markerId ↔ position            │
├─────────────────────────────────────────────────────────────┤
│  Canvas2D Scene Heatmap   │  Metrics Panel (per device)      │
│  Canvas2D Scatter Plot    │  Recommendations                 │
│                           │  Export JSON                     │
└─────────────────────────────────────────────────────────────┘
```

## Data Flow

1. **Gateway WS** connects to `ws://localhost:8081`
   - Listens for `td.frame.v1`
   - Extracts `statusDelta[].rssi`, `packetLossPercent`, `quality`
   - Stores per-device state + 2-minute sliding history

2. **Tracker Polling** every 500ms
   - `GET /api/objects` → ArUco marker positions (`scene_x`, `scene_y`)
   - `GET /api/scene` → stage dimensions

3. **Fusion**
   - Matches device label (1–12) to `marker_id`
   - Computes distance to nearest ESP module
   - Appends `{ts, rssi, x, y, dist, espId}` to history

4. **Render** every 1000ms
   - Scene canvas: floor plan + heatmap dots + device labels
   - Scatter canvas: distance vs RSSI
   - Metrics panel: current values + trend arrows
   - Recommendations: rule-based advice

## ESP Position Mapping

Default positions (scene quadrants):

| Module | Position (relative to scene origin) |
|--------|-------------------------------------|
| E1 | (width×0.25, height×0.25) |
| E2 | (width×0.75, height×0.25) |
| E3 | (width×0.25, height×0.75) |
| E4 | (width×0.75, height×0.75) |

> **TODO Phase 3.5**: Read actual ESP positions from ArUco markers attached to ESP cases.

## Color Coding

| RSSI | Color | Meaning |
|------|-------|---------|
| ≥ -50 dBm | 🟢 green | Excellent |
| -60 to -50 | 🟡 lime | Good |
| -70 to -60 | 🟠 amber | Fair |
| -80 to -70 | 🟠 orange | Weak |
| < -80 | 🔴 red | Critical |

## Recommendations (Rule Engine)

Current rules:
1. **RSSI < -80** → "Move closer to nearest ESP or add repeater"
2. **RSSI < -70** → "Weak signal, consider repositioning"
3. **Packet loss > 5%** → "Check interference or reduce distance"
4. **ESP with zero samples** → "Check power/antenna"

> **TODO Phase 3.5**: ML-based prediction from history trend.

## Export Format

```json
{
  "exportedAt": "2026-05-10T10:00:00Z",
  "scene": { "width": 12, "height": 8, "origin_offset_x": 0, "origin_offset_y": 0 },
  "espPositions": { "E1": { "x": 3, "y": 2 }, ... },
  "devices": [
    {
      "deviceId": "fc:e3:27:df:34:61",
      "label": "2",
      "markerId": "2",
      "position": { "x": 4.2, "y": 3.1 },
      "lastRssi": -42,
      "lastPacketLoss": 0.5,
      "quality": "ok",
      "sampleCount": 145
    }
  ],
  "recommendations": [...]
}
```

## Access

Open Theater Tracker Operator page (`operator.html`) → **Sandboxes** → **📡 Signal Lab**.

Or directly: `http://<tracker-host>/signal-lab.html`

## Future Work

- [ ] ArUco markers on ESP cases → real positions
- [ ] 3D WebGL heatmap (reuse Tracker renderer)
- [ ] ML trend prediction
- [ ] Automatic optimal-placement suggestion with coordinate output
