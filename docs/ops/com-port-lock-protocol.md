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

## Canonical command

```powershell
pwsh -NoProfile -File .\scripts\com-port-guard.ps1 -Port COM4 -ControlPort 18777
```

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

