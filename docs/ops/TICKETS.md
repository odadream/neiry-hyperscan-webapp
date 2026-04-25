# Deferred Tickets / Known Issues

## Adapter physical presence vs registry state

**Status:** Deferred  
**Component:** Dashboard / Gateway / HotSwap  
**Date:** 2026-04-25

### Problem
`hotswap.py status` (and therefore the Dashboard) lists 6 Bluetooth adapters, but only the built-in **Intel** adapter is actually physically present and functional.

The other adapters (`rtl54`, `rtl53`, `asus`) are either:
- Physically unplugged, or
- Showing **Code 31** (device not working) on Windows 11 24H2

Yet they still appear in the adapter registry and pollute the Dashboard adapter list.

### Impact
- "Active only" filter in Dashboard still shows non-functional entries if they report as `idle`/`ok` in registry.
- Operator cannot tell at a glance which adapter is actually usable.

### Proposed Fix
Filter adapters by **real USB/PCI presence** before reporting to the Dashboard:

- **Windows:** `Get-PnpDevice -Class Bluetooth` or `devcon status` to verify the adapter is actually enumerated and working.
- **Linux:** `hciconfig` / `bluetoothctl list` to verify HCI device is up.

Update `system-monitor.ts` (Gateway) to run this check alongside `hotswap.py status`, or add a `--verify` flag to `hotswap.py`.

### Acceptance Criteria
- [ ] Only adapters that are physically present and not in error state appear in Dashboard by default.
- [ ] Code 31 / unplugged adapters are hidden or explicitly marked as "unavailable hardware".
