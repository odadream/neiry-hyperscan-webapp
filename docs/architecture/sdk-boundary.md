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

Broader repository layout (multi-domain): [monorepo-layout.md](monorepo-layout.md).

