# Hardware gates (E0 / E1) — audit preflight

When `-Hardware` is enabled, `hardwareGates` may **skip** lab scripts (no `major`) if:

1. **pylsl missing** — `count-neiry-lsl-streams.py` prints `-1`; both gates skipped; info `HW-pylsl-missing`.
2. **Neiry EEG LSL count &lt; 3** — E0/E1 prerequisites not met; info `HW-e0-e1-skipped-no-lsl`.
3. **E1 only** — needs **≥6** matching streams **and** reachable fleet `/health` (default `http://127.0.0.1:18888/health`, override via `GATEWAY_FLEET_CONTROL_URL`). Otherwise info `HW-e1-skipped`.

E0 still runs whenever stream count ≥ 3 so real lab regressions on COM/LSL quality remain `major`.
