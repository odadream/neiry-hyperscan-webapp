# Audit baseline (frozen snapshot)

Canonical first static-audit summary captured when the auxiliary audit system landed.
Re-run: `pwsh -NoProfile -File .\scripts\audit.ps1 -StaticOnly` — compare counts in `var/audit/run-<iso>/summary.md`.

**Source run:** `var/audit/run-2026-05-03T21-42-25` (mode: static)  
**Totals:** 0 blocker · 39 major · 0 minor · 0 info

---

# Audit run 2026-05-03T21:42:25.382Z (mode: static)

Duration: 34.2s · 0 blocker · 39 major · 0 minor · 0 info

Status: NOT production-ready — fix blocker / major before release.

## Top fixes (severity × frequency × radius)

1. [major] **LINT-react-hooks/refs:src/components/charts/EEGCanvas.tsx:26** — Error: Cannot access refs during render

React refs are values that are not needed for rendering. Refs should only be accessed outside of render, such as in event handlers or effects. Accessing a ref value (the `current` property) during render can cause your component not to update as expected (https://react.dev/reference/react/useRef).

D:\YandexDisk\_ODA2\Software\LAB Neiry\neiry-hyperscan-webapp\apps\dashboard\src\components\charts\EEGCanvas.tsx:26:3
  24 |   const device = useDeviceStore((s) => s.getDevice(deviceId));
  25 |   const eegBuffersRef = useRef(device?.eegBuffers);
> 26 |   eegBuffersRef.current = device?.eegBuffers;
     |   ^^^^^^^^^^^^^^^^^^^^^ Cannot update ref during render
  27 |
  28 |   useEffect(() => {
  29 |   const canvas = canvasRef.current; (apps/dashboard/src/components/charts/EEGCanvas.tsx:26)
   - Fix: cd apps/dashboard && npm run lint:fix (if available) or fix manually.
2. [major] **LINT-react-hooks/use-memo:src/components/charts/SyncGraph.tsx:160** — Error: Expected the first argument to be an inline function expression

Expected the first argument to be an inline function expression.

D:\YandexDisk\_ODA2\Software\LAB Neiry\neiry-hyperscan-webapp\apps\dashboard\src\components\charts\SyncGraph.tsx:160:25
  158 |   }, [metrics, bands, metric, band]);
  159 |
> 160 |   const nodes = useMemo(buildNodes, []);
      |                         ^^^^^^^^^^ Expected the first argument to be an inline function expression
  161 |   const stylesheet = useMemo(buildStylesheet, []);
  162 |
  163 |   // Apply edge updates onto the cytoscape Core directly (instead of forcing (apps/dashboard/src/components/charts/SyncGraph.tsx:160)
   - Fix: cd apps/dashboard && npm run lint:fix (if available) or fix manually.
3. [major] **LINT-react-hooks/use-memo:src/components/charts/SyncGraph.tsx:161** — Error: Expected the first argument to be an inline function expression

Expected the first argument to be an inline function expression.

D:\YandexDisk\_ODA2\Software\LAB Neiry\neiry-hyperscan-webapp\apps\dashboard\src\components\charts\SyncGraph.tsx:161:30
  159 |
  160 |   const nodes = useMemo(buildNodes, []);
> 161 |   const stylesheet = useMemo(buildStylesheet, []);
      |                              ^^^^^^^^^^^^^^^ Expected the first argument to be an inline function expression
  162 |
  163 |   // Apply edge updates onto the cytoscape Core directly (instead of forcing
  164 |   // React to re-render with new `elements`) — this keeps the layout stable. (apps/dashboard/src/components/charts/SyncGraph.tsx:161)
   - Fix: cd apps/dashboard && npm run lint:fix (if available) or fix manually.
4. [major] **LINT-react-hooks/purity:src/components/controls/GlobalControlsBar.tsx:50** — Error: Cannot call impure function during render

`Date.now` is an impure function. Calling an impure function can produce unstable results that update unpredictably when the component happens to re-render. (https://react.dev/reference/rules/components-and-hooks-must-be-pure#components-and-hooks-must-be-idempotent).

D:\YandexDisk\_ODA2\Software\LAB Neiry\neiry-hyperscan-webapp\apps\dashboard\src\components\controls\GlobalControlsBar.tsx:50:21
  48 |   function dispatch(action: string): void {
  49 |     setPendingAction(action);
> 50 |     const id = `c-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
     |                     ^^^^^^^^^^ Cannot call impure function
  51 |     send({ type: 'command', scope: 'global', action, id });
  52 |     setTimeout(() => setPendingAction((prev) => (prev === action ? null : prev)), 1500);
  53 |   } (apps/dashboard/src/components/controls/GlobalControlsBar.tsx:50)
   - Fix: cd apps/dashboard && npm run lint:fix (if available) or fix manually.
5. [major] **LINT-react-hooks/purity:src/components/layout/TopBar.tsx:33** — Error: Cannot call impure function during render

`Date.now` is an impure function. Calling an impure function can produce unstable results that update unpredictably when the component happens to re-render. (https://react.dev/reference/rules/components-and-hooks-must-be-pure#components-and-hooks-must-be-idempotent).

D:\YandexDisk\_ODA2\Software\LAB Neiry\neiry-hyperscan-webapp\apps\dashboard\src\components\layout\TopBar.tsx:33:48
  31 |   const fps = health?.fps.actual ?? null;
  32 |   const degraded = health?.degradation?.active ?? false;
> 33 |   const recDuration = recording && startedAt ? Date.now() - startedAt : 0;
     |                                                ^^^^^^^^^^ Cannot call impure function
  34 |
  35 |   return (
  36 |   <header className="sticky top-0 z-30 flex items-center justify-between gap-3 border-b border-slate-200 bg-white/95 backdrop-blur px-4 py-2 shadow-sm"> (apps/dashboard/src/components/layout/TopBar.tsx:33)
   - Fix: cd apps/dashboard && npm run lint:fix (if available) or fix manually.

## major (39)

### lint (33)

(Full list in `var/audit/run-2026-05-03T21-42-25/issues.jsonl` when reproduced locally — same paths as in the original `summary.md`.)

Representative areas: dashboard `EEGCanvas`, `SyncGraph`, `GlobalControlsBar`, `TopBar`, `SystemStatusPanel`, UI primitives (react-refresh), `useGateway.ts`, `legacy/logger.ts`, `main.tsx`, `types/web-bluetooth.d.ts`.

### contracts (6)

- **CON-sent-not-handled:device.quality.v1** — Gateway emits but no store handles it.
- **CON-sent-not-handled:device.artifacts.v1**
- **CON-sent-not-handled:session.status.v1**
- **CON-sent-not-handled:calibration.status.v1**
- **CON-sent-not-handled:sync.matrix.v1**
- **CON-sent-not-handled:system.reboot.status.v1**

## Module run summary

- invariants (invariants): 0.1s · 0 issues · OK
  - Scanned 155 TS/TSX files under apps/.
- typecheck (typecheck): 12.0s · 0 issues · OK
  - cli: OK · gateway: OK · esp32-bridge: OK · dashboard: OK
- lint (lint): 7.1s · 34 issues · EXIT 1
  - dashboard eslint exit 1
- build (build): 15.0s · 0 issues · OK
  - dashboard: OK · gateway: OK · dsp-engine import: OK
- contracts (contracts): 0.0s · 6 issues · EXIT 1
  - gateway emits: 19, stores handle: 7, dashboard commands: 4
- plan (plan): 0.0s · 0 issues · OK
  - doc-linked scripts: 8, *-gate.ps1 on disk: 6
