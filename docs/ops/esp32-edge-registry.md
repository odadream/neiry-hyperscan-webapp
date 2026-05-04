# ESP32 Edge Registry (E1, E2, E3, ...)

> **Why:** every physical ESP32-C5 board in the lab is identified by a stable
> **label on its case** (`E1`, `E2`, ...), independent of which USB port or COM
> number Windows assigns at the moment. The mapping `label ↔ chip` is keyed by
> the EFUSE base MAC (the same string `esptool.py read_mac` prints), so the
> identity survives reflashes, USB hub swaps and driver reinstalls.

The registry is **the single source of truth** for module ids used in:

- `ESP32_MODULE_ID` env var of `apps/esp32-bridge`
- LSL outlet name prefix (`Neiry-E1-…`)
- per-module log directories (`var/logs/esp32-bridge/E1/...`)
- fleet `/health` and `/modules` payloads
- runbooks and research notes (`docs/research/esp32-multi-device-pipeline.md`,
  `docs/ops/e1-multi-bridge.md`)

## Files

| File | Role |
|------|------|
| [`docs/devices/esp32-edge-registry.json`](../devices/esp32-edge-registry.json) | Canonical list of physical boards. **Edit by hand** or via wizard below. Commit changes. |
| [`scripts/esp32-edge-lab-wizard.ps1`](../../scripts/esp32-edge-lab-wizard.ps1) | **Интерактивная настройка:** по шагам «подключите E1 / E2 / …», снятие `read_mac` в реестр (`-Register`) и/или прошивка (`-Flash`, опционально `-Build`). |
| [`scripts/resolve-esp32-modules.ps1`](../../scripts/resolve-esp32-modules.ps1) | For each COM port: read base MAC via `esptool`, look up the label in the registry, write `var/temp/esp32-modules.json`. |
| [`scripts/preflight-edge.ps1`](../../scripts/preflight-edge.ps1) | Calls the resolver before checking the profile (toggle with `-AutoResolve` / `-NoAutoResolve`). |

## Schema

```jsonc
{
  "modules": [
    {
      "label":   "E1",                 // stable lab label, what's stickered on the case
      "baseMac": "3c:dc:75:82:1d:fc",  // EFUSE WiFi/STA MAC; what 'esptool.py read_mac' prints
      "btMac":   "3c:dc:75:82:1d:fe",  // optional Bluetooth MAC (typically baseMac+2 on Espressif)
      "board":   "esp32-c5-devkitc-1-v1.2",
      "antenna": "pcb",                // "pcb" | "ufl" | "external"
      "notes":   "free-form lab note"
    }
  ]
}
```

`baseMac` is the only required identifier. `btMac` is recommended once known
(the firmware `bridge.ready` event reports both for online sanity-check).

## Capturing the MAC of a new board

1. Plug the board into any free USB port. Note the COM number from
   Device Manager (or `[System.IO.Ports.SerialPort]::GetPortNames()` in PowerShell).
2. Make sure no other process holds the COM:
   ```powershell
   pwsh -NoProfile -File .\scripts\com-port-guard.ps1 -Port COMx -ControlPort 18777
   ```
3. Read the MAC with esptool (the IDF Python env already ships it):
   ```powershell
   python -m esptool --port COMx read_mac
   ```
   Look for `BASE MAC: xx:xx:xx:xx:xx:xx` in the output.
4. Add a new entry to `docs/devices/esp32-edge-registry.json` with the next
   free `Ex` label, the `baseMac`, the board variant and a short note (PCB vs.
   external antenna, sticker colour, anything that helps).
5. Commit. The next `preflight-edge.ps1` run will pick the board up
   automatically.

## Интерактивный мастер (рекомендуется для новых плат и перепутанных стикеров)

**Если метки на корпусе (E1, E2…) не совпадают с тем, что видит система по `bridge.ready`** — считать `baseMac` заново: тот же сценарий **«подключите только плату с наклееккой Ex»**.

Первичная привязка наклеек **E1, E2, …** к чипу (без угадывания COM):

```powershell
pwsh -NoProfile -File .\scripts\esp32-edge-lab-wizard.ps1 -Register
```

Только нужные узлы:

```powershell
pwsh -NoProfile -File .\scripts\esp32-edge-lab-wizard.ps1 -Register -Labels @('E1','E3')
```

Скрипт по очереди просит оставить **только одну** плату с нужной меткой, читает
`BASE MAC` через `esptool read_mac`, проверяет дубликаты и дописывает
`docs/devices/esp32-edge-registry.json` (с резервной копией `.bak-*`).

Прошивка тем же сценарием (после правок прошивки), по одной плате за раз:

```powershell
pwsh -NoProfile -File .\scripts\esp32-edge-lab-wizard.ps1 -Flash -Build
```

Объединить запись MAC и прошивку в одном сеансе:

```powershell
pwsh -NoProfile -File .\scripts\esp32-edge-lab-wizard.ps1 -Register -Flash -Build
```

## Workflow with the resolver

```powershell
# 1) Build esp32-bridge dist once if needed
cd apps\esp32-bridge ; npm run build ; cd ..\..

# 2) Resolve current COMs to lab labels (writes var/temp/esp32-modules.json)
pwsh -NoProfile -File .\scripts\resolve-esp32-modules.ps1

# 3) Preflight + orchestrator (existing flow)
pwsh -NoProfile -File .\scripts\preflight-edge.ps1
pwsh -NoProfile -File .\scripts\esp32-multi-bridge-orchestrator.ps1
```

The resolver:

- iterates over either an explicit `-Ports COM4,COM5` list or all serial ports
  on the host;
- runs `python -m esptool --port COMx read_mac` per port;
- looks the MAC up in the registry;
- writes a profile with `id = E*` and `serial = current COMx`;
- **fails loudly** if any present MAC is not in the registry, with a hint to
  add a new entry first.

`preflight-edge.ps1 -AutoResolve` (default on) calls the resolver before its
own checks. Use `-NoAutoResolve` if you want to keep an existing profile
untouched.

## Online sanity-check (firmware → bridge)

The firmware reports both MACs in its `bridge.ready` event:

```json
{"type":"bridge.ready","ts":"...","payload":{"bleMac":"3c:dc:75:82:1d:fe","efuseMac":"3c:dc:75:82:1d:fc"}}
```

`apps/esp32-bridge` consumes the event and:

- looks `efuseMac` (or `bleMac` if `efuseMac` is absent) up in the registry;
- if the resulting label does not match `ESP32_MODULE_ID`, logs a **warning**
  (`edge-registry-mismatch`) — useful to catch a swapped USB cable mid-session;
- exposes `bleMac` and `efuseMac` in the `/health` JSON.

## FAQ

- **Why not USB serial?** USB-UART serials on dev-kits are sometimes empty
  or shared across boards, and a different USB-to-UART chip changes the value.
  The MAC is burnt into EFUSE — it's the only per-chip identity that survives
  every cable swap.
- **Why not COM number?** Windows assigns COM ports per (device, USB port)
  pair. Plugging into a different hub usually changes the number.
- **What if I have boards without USB serial / can't reach esptool?** You can
  still seed the registry manually from `idf.py monitor` boot logs (NimBLE
  prints the BT addr) or from the new `bridge.ready` payload after a one-shot
  flash.
