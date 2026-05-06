# Cycle audit — 2026-05-04 (multi-cycle root cause)

Status: investigative report (read-only deliverable). Code fixes that
follow from this audit are tracked separately and implemented in the
same change set:
[`apps/gateway/src/command-executor.ts`](../../apps/gateway/src/command-executor.ts),
[`apps/dashboard/src/components/system/SystemStatusPanel.tsx`](../../apps/dashboard/src/components/system/SystemStatusPanel.tsx),
[`apps/dashboard/src/components/layout/Sidebar.tsx`](../../apps/dashboard/src/components/layout/Sidebar.tsx),
[`scripts/start-services.ps1`](../../scripts/start-services.ps1).

## 1. Cycles in scope

All four cycles run from the same workstation against the standard
launcher. Source artifacts: `var/logs/cycle/cycle-2026-05-04T*/`.

| Cycle | `withDsp` / `withCli` / `noEsp` | UI events | Outcome (operator) |
|-------|---------------------------------|-----------|--------------------|
| `cycle-2026-05-04T08-23-47Z` | `true` / `false` / `false` | 17 events + a second `cycle.start` on the same `runId` | Headsets 6 + 5 went solid green. Card 6 showed `streaming` before any Start press. `start_all` ack `Headband: already streaming; ... start failed; ...`. After a stack restart, second pass `connect_all`/`disconnect_all` timed out (15 s). |
| `cycle-2026-05-04T12-07-15Z` | `false` / `false` / `false` | only `cycle.start` + `cycle.end` (~36 s) | Stack came up but dashboard never produced a `command.dispatched` — likely closed early. |
| `cycle-2026-05-04T12-20-41Z` | `false` / `false` / `false` | only `cycle.start` + `cycle.end` (~138 s) | Same as above, slightly longer; no commands. |
| `cycle-2026-05-04T12-29-46Z` | `false` / `false` / `false` | 11 events | Only headset 5 then 6 entered `streaming` after `Connect All`, without operator pressing Start. `start_all` ack `Headband: already streaming; Headband: already streaming; Headband: start failed; Headband: start failed`. |

Manifests live in `run.json` next to each cycle.

## 2. Evidence summary

### 2.1 ESP fleet did not produce traffic during the cycles

- `var/logs/esp32-bridge/E1|E2|E3/run_2026-05-04T*` — **no entries** for
  May 4 cycles. The newest May 4 directory is `m1/run_2026-05-04T03-49-25-294Z`
  (well before the first cycle at 08:23Z).
- `var/logs/fleet/` — last file is `fleet-20260503-085733.jsonl`. No
  fleet-observe rollup exists for May 4.
- `gateway.health.v1.espNodes[]` is broadcast by the Gateway only when
  the fleet HTTP endpoint is reachable; we have no client-side proof
  it ever became non-empty for these cycles, since the dashboard does
  not log health frames into `ui.jsonl`. Operator note in step A7:

  > "**System Status** → `espNodes`, `healthy`, `silenceMs` — не вижу
  > таких названий в dashboard, не могу проверить статусы."

### 2.2 `command.ack` strings are CLI-shaped, not ESP-shaped

ESP relay returns module-prefixed strings like `<mac>: stream.start ok`
or `Module 'E1' not on fleet /health (have: ...)` (see
[`apps/gateway/src/command-executor.ts`](../../apps/gateway/src/command-executor.ts)
`tryEspIngressStreamAction`).

What the cycles actually carried:

```
cycle-2026-05-04T08-23-47Z / start_all → Headband: already streaming; Headband: already streaming; Headband: start failed; Headband: already streaming
cycle-2026-05-04T08-23-47Z / connect_all #2 → Command timeout (connect_all)
cycle-2026-05-04T08-23-47Z / disconnect_all → Command timeout (disconnect_all)
cycle-2026-05-04T12-29-46Z / start_all → Headband: already streaming; Headband: already streaming; Headband: start failed; Headband: start failed
cycle-2026-05-04T12-29-46Z / connect_all → Command timeout (connect_all)  (15 s gateway timer)
```

`Headband: …` is the format produced by the Windows CLI IPC handler in
[`apps/cli/src/core/index.ts`](../../apps/cli/src/core/index.ts)
(`case 'start_all':` ~ line 808). That means in every cycle that
exercised commands, the Gateway took the **CLI fallback** branch in
`executeGlobal('start_all')`, which fires only when
`tryEspIngressStreamAction` returns `null` — i.e. when
`Unifier.getIngressSnapshot()` yields zero rows tagged
`source: 'esp32'`.

### 2.3 ESP bridge auto-streams

`buildStreamStartCommands` in
[`apps/esp32-bridge/src/services/headband-session-manager.ts`](../../apps/esp32-bridge/src/services/headband-session-manager.ts)
is invoked from `handleEvent` on `diag.state mtu-exchanged` (and as a
fallback from `diag.tick` once `servicesReady`). The bridge therefore
sends `stream.start` on every freshly connected headset without any
dashboard input. Operator note (12-29):

> "Connect All — подключилась только 5-ая гарнитура. Затем 6-ая,
> вошли в state streaming, хотя я не нажимал start all."

This is expected firmware behaviour, not a bug — but the dashboard
must label it so the operator does not interpret `streaming` as
"someone else pressed Start".

### 2.4 `connect_all` / `disconnect_all` only routed to CLI

[`apps/gateway/src/command-executor.ts`](../../apps/gateway/src/command-executor.ts)
`executeGlobal` for these two actions calls `sendCLIBroadcast(action)`
unconditionally. There is no ESP path. With no CLI running and ESP
present, the dashboard reaches the 15 s timeout, then the Gateway
follows ~2 s later with the matching error ack — explaining the
double "timeout" / "error" pair seen in `cycle-2026-05-04T08-23-47Z`.

### 2.5 `Scan` button forces Windows CLI even in ESP-primary mode

`scanRestart` calls `startCLI` if no PID is registered, then
unconditionally launches `node tsx … src/core/index.ts --auto …` ([command-executor.ts](../../apps/gateway/src/command-executor.ts)
~`startCLI`). In ESP-primary mode this creates a second BLE owner
which conflicts with the ESP fleet (forbidden by
[`docs/ops/refactor-esp32-primary-pipeline.md`](../ops/refactor-esp32-primary-pipeline.md)).
Operators press Scan reflexively per
[`docs/ops/lab-pipeline-runbook.md`](../ops/lab-pipeline-runbook.md) (ранее `system-cold-start-shutdown.md`).

## 3. Root causes

```mermaid
flowchart TD
  Operator[Operator: Scan] --> ScanRoute["Gateway scanRestart"]
  ScanRoute --> WinCli["Spawn Windows CLI --auto"]
  WinCli --> DualIngress["Dual ingress with ESP fleet"]
  EspFleet["ESP fleet (orchestrator + bridges)"] -. "no run logs on 2026-05-04" .-> NoEspState["Unifier: no source=esp32 rows"]
  NoEspState --> StartAllRoute["start_all -> tryEspIngressStreamAction returns null"]
  StartAllRoute --> CliFallback["sendCLIBroadcast -> CLI message"]
  ConnectAll["connect_all"] --> OnlyCli["Always sendCLIBroadcast (no ESP relay)"]
  OnlyCli --> Timeout["Timeout 15s if CLI idle"]
```

1. **RC1.** ESP fleet did not produce ingress events during the May 4
   cycles. Bridge run directories are empty for the cycle window;
   Gateway never accumulated a `source: 'esp32'` row, so all
   ESP-aware code paths fell through to CLI.
2. **RC2.** `Scan` forces a Windows BLE CLI even when ESP is supposed
   to be the only ingress, creating dual-ingress pressure on the same
   MACs.
3. **RC3.** `connect_all` / `disconnect_all` are CLI-only by design —
   no ESP relay exists. With ESP-primary stacks the buttons can only
   time out.
4. **RC4.** Dashboard does not surface a top-level "ESP fleet alive?"
   cue. `espNodes / silenceMs` live deep inside the System Status
   panel and use names that operators do not recognise.
5. **RC5.** ESP bridge auto-streams immediately after MTU exchange, so
   cards become `streaming` before the operator presses Start All.
   Without a UI marker, operators cannot tell autonomous behaviour
   apart from a stale or wrong status.

## 4. Roadmap of fixes (implemented alongside this audit)

The following targeted edits land in the same change set as this
document:

- **A. ESP relay for `connect_all` / `disconnect_all`** in
  [`apps/gateway/src/command-executor.ts`](../../apps/gateway/src/command-executor.ts)
  — adds `tryEspIngressLifecycleAction` next to the existing
  `tryEspIngressStreamAction`. POSTs `device.connect` /
  `device.disconnect` to each fleet bridge over its control port (only
  rows with `source === 'esp32'` and a `moduleId`); CLI fallback
  preserved when the snapshot has no matching rows.
- **B. Dashboard ESP fleet badge** in
  [`apps/dashboard/src/components/system/SystemStatusPanel.tsx`](../../apps/dashboard/src/components/system/SystemStatusPanel.tsx)
  — top-of-panel chip showing
  `ESP fleet: idle | N/M healthy | 0/M healthy (silence>4s)`. Tooltip
  cites `espNodes / silenceMs` so operators see the same names they
  read in runbooks.
- **C. `ESP auto-stream` marker** on Sidebar cards
  ([`apps/dashboard/src/components/layout/Sidebar.tsx`](../../apps/dashboard/src/components/layout/Sidebar.tsx))
  shown when `source === 'esp32'` and `connectionState === 'streaming'`.
- **D. `Scan` no longer spawns CLI by default**
  ([`apps/gateway/src/command-executor.ts`](../../apps/gateway/src/command-executor.ts)
  `scanRestart`). New env `GATEWAY_SCAN_USES_CLI` (set to `1` from
  [`scripts/start-services.ps1`](../../scripts/start-services.ps1) only
  when launched with `-WithCli`) gates the historical behaviour. When
  unset / `0`, `scan` sends `ble_rescan` only if a Gateway-spawned CLI
  IPC process is already alive; otherwise it returns a soft success
  message so the operator is not tricked into thinking Windows BLE is
  active.

## 5. Out of scope for this audit

- Fleet auto-recovery / health-watchdog logic (separate concern).
- `cycle-report.ps1` "Wall time since manifest.startedAt" math is off
  (the column shows ~2 526 000 s in the May 4 reports). This is
  cosmetic and intentionally **not** patched here.
- Dashboard rewording of operator-visible step text — only fix B/C
  add new UI text in this change set.

## 6. How to verify on the next cycle

After a fresh `pwsh -NoProfile -File .\scripts\start-services.ps1`:

1. Top of `SystemStatusPanel` should show `ESP fleet: N/M healthy`
   within ~1 s of Gateway socket open. If it stays `idle`, the
   orchestrator never started bridges — fix that before A6 onward.
2. Press Scan (no `-WithCli` flag): `command.ack` should read
   `Scan request ignored (ESP-primary, no CLI; use ESP discovery)` or
   `BLE rescan refreshed` (when CLI was already running for some
   reason). It must not say `CLI started. Devices will appear
   automatically.`
3. Press Connect All: ack should be a list of MAC-prefixed messages
   (`<mac>: device.connect ok` etc.) when ESP rows are present, not
   `Command timeout (connect_all)`.
4. After the bridge auto-starts streaming, Sidebar cards must carry
   the `ESP auto-stream` chip alongside the `Hz / loss` line.
