# DSP Engine Tests & Validation

## Quick Start

### Mock LSL Test (no hardware)
```powershell
cd apps/dsp-engine
# Terminal 1: Mock EEG streams
python tests/lsl-mock-generator.py

# Terminal 2: DSP Engine
$env:DSP_CONFIG="config.json"; python src/main.py

# Terminal 3: OSC monitor
python tests/osc-sniffer.py 7002
```

### Full Validation: SDK vs DSP Engine
```powershell
cd apps/dsp-engine/tests
.\validate-vs-sdk.ps1 -Duration 60 -DeviceLabel 5
```

This will:
1. Switch device #5 to Windows (for SDK)
2. Record 60s via native Capsule SDK
3. Switch device #5 to ESP32
4. Record 60s via ESP32 → Bridge → LSL → DSP Engine
5. Compare both recordings

### Offline Bandpower from SDK CSV
```powershell
python tests/offline-bandpower.py var/validation/sdk_dev5_60s.csv --compare var/validation/session_*/bandpower.jsonl
```

## Test Files

| File | Purpose |
|------|---------|
| `lsl-mock-generator.py` | Creates 3 synthetic EEG LSL streams |
| `osc-sniffer.py` | UDP OSC listener for debugging |
| `test-integration.ps1` | Automated integration test (mock → DSP → OSC) |
| `validate-vs-sdk.ps1` | Full validation pipeline (SDK vs DSP) |
| `offline-bandpower.py` | Compute bandpower from SDK raw CSV offline |
