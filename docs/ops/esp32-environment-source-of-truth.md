# ESP32 Environment Source of Truth

This document defines the only supported environment for ESP32-C5 firmware and bridge work in this repository.

## Canonical Environment

- ESP-IDF: `v5.5`
- IDF root: `C:\esp\v5.5\esp-idf`
- IDF tools path: `C:\Users\daler\.espressif`
- Target chip: `esp32c5`
- Primary serial port: `COM4`
- Bridge baud rate: `921600`
- Bridge default serial path: `COM4` (`apps/esp32-bridge/src/config.ts`)

## Canonical Activation Command

```powershell
. .\scripts\esp-idf-env.ps1
idf --version
```

Expected output: `ESP-IDF v5.5`.

## Single Flash Workflow (Canonical)

```powershell
. .\scripts\esp-idf-env.ps1
cd apps/esp32-firmware
idf set-target esp32c5
idf build
idf -p COM4 flash
```

## Full Reset Workflow (Only with Explicit Approval)

```powershell
. .\scripts\esp-idf-env.ps1
cd apps/esp32-firmware
idf -p COM4 erase-flash
idf -p COM4 flash
```

## Runtime Tooling Dependencies

### Python (host diagnostics and validation scripts)

Minimum packages used in this repository:

- `pyserial` (serial probes and scripts)
- `pylsl` (LSL bridge and validation)
- `numpy` (DSP and analysis scripts)
- `python-osc` (OSC tooling)
- `bleak` (legacy BLE diagnostics in `scripts/legacy/ble-debug`)

Suggested install command (active user Python environment):

```powershell
python -m pip install --upgrade pip
python -m pip install pyserial pylsl numpy python-osc bleak
```

## Runtime Evidence Snapshot (2026-04-30)

- `idf --version` reports `ESP-IDF v5.5`.
- Serial probe reports board available on `COM4`.
- Current host Python had only `pyserial`; `pylsl`, `numpy`, `python-osc`, `bleak` were missing and should be installed for full workflow.

## Rule

If any doc, script, or command example conflicts with this file, this file wins and the conflicting artifact must be updated.
