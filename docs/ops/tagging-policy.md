# Tagging Policy

This repository has historical tags from multiple release tracks that used plain
`vX.Y.Z` in the same namespace. To avoid ambiguity, keep legacy tags and use
namespaced tags for all current/future releases.

## Legacy Tags (kept for compatibility)

- `v0.2.0` - multi-device EEG hyperscanning milestone
- `v0.4.0` - dashboard v2 + gateway v1 milestone
- `v0.5.0` - ESP32 streaming baseline
- `v0.6.0` - ESP32/SDK/CLI baseline validation
- `v1.2.0` - unified device registry milestone
- `v3.0.0` - HotSwap production release
- `v3.0.1` - current patch snapshot

## Harmonized Namespace

Use `<track>/vX.Y.Z`:

- `track/monorepo` - overall integrated milestones
- `track/esp32` - ESP32 firmware/bridge stack
- `track/gateway` - gateway/dashboard transport
- `track/hotswap` - adapter hotswap subsystem
- `track/registry` - device registry and inventory model

Examples:

- `track/monorepo/v3.0.1`
- `track/esp32/v0.6.0`
- `track/hotswap/v3.0.0`

## Rules

1. Do not delete or rewrite historical tags unless explicitly required.
2. For new releases, create both:
   - a namespaced track tag (`track/.../vX.Y.Z`)
   - optional global `vX.Y.Z` only for monorepo-wide releases.
3. Patch tags (`Z`) are for backward-compatible fixes within a track.
