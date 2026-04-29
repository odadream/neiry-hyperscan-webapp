# BLE Seamless Handover: Research Notes

> **Status:** Research complete. Implementation deferred.  
> **Date:** 2026-04-29  
> **Context:** Headband Pro (S/N 821654) bonded to one adapter at a time. Cross-platform switch requires pairing mode. User asked if seamless failover is possible without re-pairing.

---

## Problem Statement

In production, a scenario is possible where one channel (adapter) fails and the headband needs to be seamlessly switched to another channel (another ESP32, Orange Pi, or PC). The current limitation:

- **Headband Pro stores exactly one LTK bond.**
- **Cross-platform switch** (Windows ↔ Linux ↔ ESP32) **always requires pairing mode** (fast blink).
- This is acceptable for lab/manual ops, but **not acceptable for autonomous failover**.

---

## Root Cause

| Layer | Limitation |
|-------|-----------|
| **Headband Pro firmware** | Stores only **one** bond. New bond overwrites the old one. |
| **Windows** | LTK is stored in **encrypted registry/DPAPI**. Cannot be exported or cloned. |
| **Linux** | LTK stored in `/var/lib/bluetooth/<adapter>/<mac>/info`. **Can** be read/written. |
| **ESP32 (NimBLE)** | Bonding info stored via `ble_store_*` APIs. **Can** be written manually. |

The BLE **standard itself** supports multi-bonding (peripheral can store multiple peer keys). The one-bond limit is a **firmware-level decision** by Neiry.

---

## Options Evaluated

### Option A: Pairing without Bonding (Just Works) ⭐ Most Promising

**Idea:** Disable bonding entirely. Use LE Legacy Pairing with `TK=0` (Just Works) and **do not** persist keys. Every reconnect triggers a silent automatic re-pairing without user interaction or pairing mode.

**Pros:**
- No pairing mode required.
- Works across all platforms (Windows, Linux, ESP32).
- Headband stays in advertising → any central can connect.

**Cons:**
- Less secure (vulnerable to MITM in theory).
- Headband firmware may **require** bonding for write/notify access. Unknown.
- Slightly higher latency on reconnect (key exchange every time).

**Feasibility:** Requires ESP32 firmware change: set `bonding=0`, `mitm=0`, `io_cap=NONE` in security parameters. Then test if Headband Pro accepts writes without a bonded connection.

---

### Option B: Bond Cloning (Shared LTK)

**Idea:** Copy the LTK from one central to another so both share the same key. The peripheral sees them as the "same" device.

**Pros:**
- True seamless handover. No key exchange on reconnect.
- Works if both centrals are under our control.

**Cons:**
- **Windows:** Impossible. LTK is encrypted by the OS.
- **iOS/Android:** Impossible. No API to access bonding keys.
- **Linux → ESP32:** Possible but fragile. Requires parsing hex dumps and calling `ble_store_write_peer_sec()`.
- Violates the spirit of BLE security model.

**Feasibility:** Limited to Linux/Linux or Linux/ESP32 clusters. Not viable for Windows.

---

### Option C: Multi-Bonding in Headband Firmware

**Idea:** Request Neiry to update Headband Pro firmware to support multiple bonds (e.g., via Nordic peer_manager which already supports this).

**Pros:**
- Cleanest solution. No workarounds.
- Standard BLE feature.

**Cons:**
- Requires vendor (Neiry) firmware update.
- Unknown if/when this would happen.

**Feasibility:** Long-term. Should be raised with Neiry support.

---

### Option D: Directed Advertising + Whitelist (No Security)

**Idea:** Disable all security. Use open connection with whitelist.

**Cons:**
- Headband Pro likely requires encryption for EEG characteristic access.
- Not recommended for production.

---

## Recommendation for Production Failover

| Scenario | Recommended Approach |
|----------|---------------------|
| **Linux ↔ ESP32** | **Bond cloning** via shared LTK state file. Orange Pi and ESP32 can share the same key. |
| **Windows ↔ Linux/ESP** | **Pairing without bonding** on Linux/ESP side. Keep Windows as the "primary" bonded adapter. Linux/ESP connect as "guests" without bond. |
| **All → All (ideal)** | **Pairing without bonding** everywhere. Requires validation that Headband Pro accepts unbonded writes. |
| **Long-term** | Request **multi-bonding firmware** from Neiry. |

---

## Action Items (Deferred)

1. **ESP32 firmware branch:** Create `feat/no-bonding` with `bonding=0`, `mitm=0`, `io_cap=NONE`.
2. **Validation test:** Check if Headband Pro accepts `device.connect` → `write_handle` → `start-signal` without bonded connection.
3. **If test passes:** Update hotswap logic to skip `win_ble_remove_bonding` and `esp32_ble_pair`. Use direct connect.
4. **If test fails:** Evaluate bond cloning for Linux/ESP cluster only. Windows remains manual.

---

## References

- Nordic DevZone: [Share LTK between two centrals](https://devzone.nordicsemi.com/f/nordic-q-a/48467/share-ltk-between-two-centrals) — confirms iOS/Android/Windows do not allow LTK export.
- Nordic DevZone: [Understanding BLE Bonding & Whitelists](https://devzone.nordicsemi.com/f/nordic-q-a/98912/understanding-ble-bonding-whitelists/424394) — multi-bonding is possible with `pm_peer_count()`.
- Kynetics: [BLE Pairing and Bonding Primer](https://technotes.kynetics.com/2018/BLE_Pairing_and_bonding/) — LTK, EDIV, Rand, IRK, CSRK.
- PunchThrough: [BLE Pairing and Bonding Guide](https://punchthrough.com/ble-pairing-and-bonding-guide/) — pairing without bonding use cases.
- AGENTS.md `neiry-hyperscan-webapp` — Headband Pro bonding rules (one bond, cross-platform requires pairing mode).
