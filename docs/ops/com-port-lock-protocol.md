# COM Port Lock Protocol (ESP32 / COM4)

This protocol standardizes how agents and operators should work with ESP32 serial port locks on Windows.

## Why this is needed

`COM4` lock issues cause false negatives: orchestrator fails before test logic starts, and debugging is polluted by stale processes.

## Golden rules

1. Always run a lock-guard step before flash or orchestrator run.
2. Never run parallel bridge/orchestrator sessions against the same COM port.
3. Prefer graceful shutdown first, force-kill only known ESP-related processes.
4. If COM remains busy after protocol, treat it as external holder (IDE monitor, serial terminal, third-party tool).

## Standard protocol

1. Graceful stop:
   - POST `http://127.0.0.1:18777/shutdown`
2. Targeted cleanup:
   - kill stale `esp32-test-orchestrator.ps1`
   - kill stale `apps/esp32-bridge` Node processes
3. Probe COM:
   - open/close COM port programmatically
   - retry with short backoff
4. Only after successful probe run flash/tests.

## Canonical commands

**Single edge (legacy):**

```powershell
pwsh -NoProfile -File .\scripts\com-port-guard.ps1 -Port COM4 -ControlPort 18777
```

**Fleet — all COM/control pairs from profile** (generate profile first with `scripts/resolve-esp32-modules.ps1`):

```powershell
pwsh -NoProfile -File .\scripts\resolve-esp32-modules.ps1 -Ports COM4,COM5,COM8
pwsh -NoProfile -File .\scripts\com-port-guard.ps1 -UseProfile
```

**Fleet — explicit COM list** (when you know ports but have no profile file):

```powershell
pwsh -NoProfile -File .\scripts\com-port-guard.ps1 `
  -ComPorts COM4,COM5,COM8 `
  -ControlPorts 18777,18778,18779
```

**List** processes this repo is known to spawn that match COM/serial patterns (WMI `CommandLine`, no kill):

```powershell
pwsh -NoProfile -File .\scripts\com-port-guard.ps1 -ListComProcesses
```

Patterns are defined once at the top of `scripts/com-port-guard.ps1` (`$script:ProjectComProcessPatterns`), including:

| Pattern / rule | Typical process |
|----------------|-----------------|
| `serial-relay.py` | Python TCP→COM relay (`apps/esp32-bridge/scripts/serial-relay.py`) |
| `esp32-test-orchestrator.ps1` | Single-edge orchestrator |
| `esp32-multi-bridge-orchestrator.ps1` | Fleet orchestrator |
| `esp32-bridge` | Node bridge (`apps/esp32-bridge`, `dist/index.ts`, `tsx src/index.ts`) |
| `ESP32_SERIAL_PATH` | Env-driven bridge/orchestrator launches |
| `idf.py monitor` | ESP-IDF serial monitor (opens COM) |
| ` -SerialPort <Port>` | Scripts passing `-SerialPort COM4` (etc.) for the `-Port` you passed |

**Note:** WMI only exposes COM usage when it appears in the process **command line**. A tool that opens `COM4` without mentioning it in argv will **not** appear here; use Task Manager / Resource Monitor / Handle for those.

Exit code:
- `0` -> COM is free
- `1` -> COM still busy (likely external holder)

## Recommended run sequence

```powershell
# 1) Ensure COM4 is free
pwsh -NoProfile -File .\scripts\com-port-guard.ps1 -Port COM4 -ControlPort 18777

# 2) Run orchestrator only if step 1 passed
pwsh -NoProfile -File .\scripts\esp32-test-orchestrator.ps1 `
  -Duration 30 -SlaSeconds 120 -MaxDevices 3 `
  -TargetMacs "c0:33:3e:e4:e5:1c,c1:b9:9b:4e:88:70,d3:78:f1:2d:93:bd" `
  -SerialPort COM4
```

## Notes

- The guard intentionally avoids killing unrelated user software.
- If lock persists, close external serial tools manually, then rerun guard.

