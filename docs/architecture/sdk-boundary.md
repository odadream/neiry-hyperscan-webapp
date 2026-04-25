# SDK Boundary

## Policy

`Capsule v2.0.40` remains outside this repository and is treated as a vendor dependency.

Do not copy the full SDK tree into this repo. Only keep:

- adapter code implemented by our team
- integration notes
- vendor license files required for redistribution

## Integration Contract

1. Wrap SDK calls behind interfaces in `libs/domains/neiry/sdk-adapters/`.
2. Keep transport and reconnection logic in `services/gateway/`.
3. Expose stable internal APIs and version them (`/api/v1`, `/api/v2`).

## Known Limitations

- **SDK .NET interface**: `CapsuleClient.dll` is a .NET assembly, not a native DLL. `ctypes` approach does not work. Use `pythonnet` or COM for automation if needed.
- **SDK LED activation**: `clCCardio_Create() + start()` activates PPG LED. This mechanism is not yet reproducible via CLI/webbluetooth.

Broader repository layout (multi-domain): [monorepo-layout.md](monorepo-layout.md).

---

*Updated: 2026-04-25*
