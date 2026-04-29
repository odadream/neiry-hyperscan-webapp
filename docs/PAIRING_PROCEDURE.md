# Pairing Procedure for Multi-Device Connection

## Problem

Neiry Headband devices can only maintain **one active BLE connection** at a time. If a device was previously connected to a phone/tablet/another PC, it will not be discoverable until re-entered into pairing mode.

Additionally, Headband Pro stores bonding keys for **ONE adapter only**. Moving between Windows and Linux (or swapping USB dongles) requires re-pairing.

## Symptoms

- `0 services after GATT connect` — device paired elsewhere
- Device not found during BLE scan — device asleep or paired elsewhere
- `scanMultiple` hangs waiting for 2nd device — only 1 device discoverable
- Connect succeeds but 0 services — cross-platform bonding conflict

## Solution: Pairing Mode

### Step 1: Prepare ALL devices

For **each** device you want to connect:

1. **Long-press the button** on the device until the LED starts blinking rapidly (~4/sec, green)
2. **Release the button** — device is now in pairing mode
3. **Keep the device within 2 meters** of the PC

> ⚠️ **Important:** Do this for ALL devices BEFORE running the scan. If you do it one-by-one, the first device may timeout before you finish with the second.

### Step 2: Pair in Windows Settings (first time only)

If this is the first time pairing with this Windows adapter:

1. Open **Settings → Bluetooth & devices → Add device → Bluetooth**
2. Select "Headband" from the list
3. Wait for "Connected" status

> **BT Adapter Change Rule:** If you changed USB dongle, remove the old "Headband" pairing first, then re-pair.

### Step 3: Run multi-device scan

```bash
cd apps/cli
npx tsx src/core/index.ts --auto --max-devices 2 --duration 60
```

### Step 4: Verify both devices connected

Check the output for:
```
[OK] Added Headband (1/2)
[OK] Added Headband (2/2)
```

## Cross-Platform Switching (HotSwap)

To move a device between Windows and OrangePi:

```bash
# Switch to Windows
python apps/cli/src/tools/hotswap/hotswap.py switch \
  -d FC:E3:27:DF:34:61 \
  -a windows_intel \
  -o "windows_session"

# Switch to OrangePi
python apps/cli/src/tools/hotswap/hotswap.py switch \
  -d FC:E3:27:DF:34:61 \
  -a orangepi_hci0 \
  -o "opi_session"
```

The script automatically:
1. Removes old bonding from previous adapter
2. Puts device in pairing mode (if needed)
3. Bonds with new adapter
4. Verifies GATT services

## Troubleshooting

| Issue | Cause | Fix |
|-------|-------|-----|
| Only 1 device found | 2nd device paired elsewhere | Long-press button on 2nd device, re-run |
| 0 services | Device paired elsewhere / wrong adapter | Remove old pairing, re-enter pairing mode |
| Connection timeout | Device too far | Move within 2 meters |
| `0x85` error | BLE connection limit | Disconnect other BLE devices |
| LED off after disconnect | Battery dead | Charge device |
| Synchronous reconnects | Aggressive watchdog / BLE stack conflict | Increase `watchdogTimeout` in config |

## Device Registry

| S/N | MAC | Status | Notes |
|-----|-----|--------|-------|
| 820976 | c3:d3:02:0e:6a:a8 | ✅ Validated | Onboarded device |
| 821654 | c0:33:3e:e4:e5:1c | ✅ Validated | Battery 95%. Requires pairing mode. |
| 822058 | fc:e3:27:df:34:61 | ✅ Validated | Battery 65%. Works via SDK + BLE. |
| 822204 | c1:ce:e2:e5:3b:a8 | ✅ Validated | New device, registered |

### Bridge Controller Registry

| Controller | Revision | Port | Status | Notes |
|------------|----------|------|--------|-------|
| ESP32-C5-DevKitC-1 | v1.2 | COM4 | ✅ Registered | See `docs/device-profile-esp32-c5-devkitc-1-v1.2.md` |

## Technical Details

- **Pairing mode duration:** ~30-60 seconds (LED blinking rapidly)
- **After pairing mode:** device enters normal advertising (slow blink ~1/sec)
- **Windows BLE cache:** may show stale device names — ignore, use MAC
- **SDK vs BLE:** SDK uses proprietary discovery; BLE uses standard advertising
- **Bonding storage:** One adapter at a time. Cross-platform switch ALWAYS requires re-pairing.

---

*Updated: 2026-04-25*
