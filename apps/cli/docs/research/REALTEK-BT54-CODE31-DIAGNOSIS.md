# Realtek BT5.4 (0BDA:A728) Code 31 Diagnosis Report

**Date:** 2026-04-24  
**Device:** Realtek Bluetooth 5.4 Adapter (VID_0BDA&PID_A728)  
**Chip:** RTL8761BUV / RTL8761BTV  
**Status:** ❌ **DEFECTIVE / INCOMPATIBLE** — abandoned  

---

## Problem

Device fails with **Code 31** (`CM_PROB_FAILED_ADD`) on Windows 11 24H2 (Build 26200).

```
Status: Error
ProblemCode: 31
ProblemStatus: 3221225473 (0xC0000001 = STATUS_UNSUCCESSFUL)
```

---

## Diagnosis Timeline

### Phase 1: Realtek Filter Driver Check

| Check | Result |
|-------|--------|
| Driver version | 1.9.1051.3013 (2024-03-20) |
| Filter binary | `RtkBtfilter.sys` — exists, signed |
| Certificate | ⚠️ **EXPIRED 2023-07-01** |
| Patch file (`rtl8761b_mp_chip_bt40_fw_asic_rom_patch_new.dat`) | ❌ Missing from SystemRoot |

**Fix applied:** Copied patch file from DriverStore to `C:\WINDOWS\`

**Result:** Code 31 persists.

### Phase 2: Certificate Analysis

```
Subject:  Realtek Semiconductor Corp.
Issuer:   DigiCert Trusted G4 Code Signing RSA4096 SHA384 2021 CA1
Valid:    2022-06-30 → 2023-07-01 ❌ EXPIRED
```

All Realtek filter driver packages on the system have **expired certificates**:

| Package | Version | Cert Expiry |
|---------|---------|-------------|
| `rtkfilter.inf_amd64_81761480712fcd20` | 1.9.1051.3 | 2023-07-01 ❌ |
| `rtkfilter.inf_amd64_fc046e5af489d4f6` | 1.9.1051.3 | 2023-07-01 ❌ |
| `rtkfilter.inf_amd64_821c30f0f5d0240f` | 1.9.1038.3 | 2022-01-14 ❌ |

Windows 11 24H2 enforces stricter driver signature validation.

### Phase 3: Generic Driver Test

Removed Realtek driver via `pnputil /delete-driver oem180.inf /uninstall /force`.

Windows auto-installed **Generic Bluetooth Adapter** (`bth.inf`, Microsoft, 2006-06-21).

**Result:** Code 31 persists.

### Phase 4: USB-Level Analysis

| Check | Result |
|-------|--------|
| USB descriptor | ✅ Reads correctly (VID_0BDA, PID_A728, REV_0200) |
| USB class | E0 (Wireless Controller), SubClass 01, Prot 01 |
| USB port | USB 3.0 Root Hub, Port 5 |
| Parent hub | ✅ Working (Intel BT on same hub, Port 10) |
| Lower/Upper filters | None |
| Power data | Normal |

**Conclusion:** Device is detected at USB level but fails Bluetooth initialization.

### Phase 5: Event Log Analysis

- **Event ID 1801** — Driver/device compatibility error (Windows Driver Foundation)
- Multiple Event ID 6 — Bluetooth radio state changes (initialization retries)
- No firmware load errors (generic driver doesn't attempt firmware load)

---

## Root Cause

The device is most likely **defective (DOA)** or has an incompatible firmware revision.

Evidence:
1. USB descriptor reads correctly → device is electrically connected
2. Both Realtek filter driver AND Microsoft generic driver fail with Code 31
3. Code 31 at BTHUSB initialization level → device doesn't respond to Bluetooth HCI commands
4. No lower/upper filter conflicts
5. Same USB hub works fine with Intel Bluetooth adapter

Alternative theory: The RTL8761BUV chip requires firmware loaded by the driver (via `RtkBtfilter.sys` + patch file). The generic Microsoft driver does not load this firmware, leaving the chip in a non-functional state. However, the Realtek driver with the patch file also failed, suggesting either:
- The patch file is wrong for this chip revision
- The chip itself is defective
- Windows 24H2 has a compatibility issue with this specific hardware revision

---

## Attempted Fixes

| Fix | Result |
|-----|--------|
| Copy firmware patch to SystemRoot | ❌ No change |
| Force generic Microsoft driver (`bth.inf`) | ❌ Code 31 persists |
| Disable/enable device | ❌ No change |
| Different driver versions (1.9.1038.3, 1.9.1051.3) | ❌ All expired certs |

---

## Newer Driver Search

| Source | Version | Date | Status |
|--------|---------|------|--------|
| Windows Update | None found | — | ❌ |
| Microsoft Update Catalog | 1.9.1051.3017 | 2025-03 | ⚠️ Requires manual download |
| Microsoft Update Catalog | 20.4039.1.1938 | 2026-03 | ⚠️ Different driver line |
| Realtek website | None published | — | ❌ |
| OEM (UGREEN CM749, TP-Link) | Unknown | — | ❌ No-name device |

---

## Recommendation

**Do not use this adapter for production.**

Options:
1. **Return to seller** (AliExpress no-name — likely DOA)
2. **Buy a proven adapter:**
   - Intel AX210 USB (guaranteed 2+ devices, modern driver)
   - TP-Link UB500/UB540 (verify Windows 11 24H2 compatibility first)
   - ASUS USB-BT500 (⚠️ also Code 31 on 24H2 — see previous research)
3. **For 3+ device shows:** Use multiple Intel-based adapters or Linux采集 nodes

---

## Related Research

- [BLED112 Windows Prototype](./BLED112-windows-prototype.md) — also abandoned
- [Device Diagnostics Report](../DEVICE_DIAGNOSTICS_REPORT.md)
- [Adapter Comparison](../../../../../docs/ops/neiry-ble-connectivity-test-methodology.md)

---

## Adapter Status Summary

| Adapter | VID:PID | Driver | Status | For Neiry |
|---------|---------|--------|--------|-----------|
| Intel Wireless Bluetooth | 8087:0026 | 22.230.0.2 | ✅ OK | **Production** — 2 devices |
| Realtek BT5.4 | 0BDA:A728 | 1.9.1051.3013 | ❌ Code 31 | **ABANDONED** — DOA |
| Realtek BT5.3 | 0BDA:A729 | 1.9.1051.3002 | ⚠️ On OrangePi | Not available on Windows |
| ASUS BT500 (×3) | 0B05:190E | 1.9.1038.3 | ❌ Code 31 | **ABANDONED** |
| BLED112 | 2458:0001 | CP210x | ⚠️ Partial | **ABANDONED** |
