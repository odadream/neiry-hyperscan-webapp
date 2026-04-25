# .kimi — AI Agent Workspace

Compact tracking files for the Neiry Hyperscan project. Designed for minimal context usage.

## Files

| File | Purpose | When to Read | Size |
|------|---------|-------------|------|
| `INDEX.md` | Navigation hub | **Always first** | ~50 lines |
| `AGENTS.md` | Full project context | Before any task | ~500 lines |
| `CONTEXT.md` | Quick facts, no prose | During task for lookup | ~110 lines |
| `PLAN.md` | Roadmap with phases/steps/status | Planning new work | ~60 lines |
| `DECISIONS.md` | Architecture decisions (ADRs) | Before architectural changes | ~115 lines |
| `DEVICES.db.md` | Known devices, SDK↔BLE cross-link | Working with hardware | ~130 lines |
| `HISTORY.log.md` | Chronological event log | Understanding past context | ~45 lines |
| `CHECKPOINTS.md` | Tested checkpoints with evidence | Validating state | ~190 lines |
| `PROTOCOL_COMPARE.md` | BrainBit vs Neiry protocol diff | Protocol work | ~60 lines |
| `NETWORK.md` | MikroTik router docs | Network issues | ~520 lines |
| `update_plan.cjs` | Script to update PLAN + HISTORY | Run after milestone | 72 lines |

## Quick Commands

```bash
# Update plan after milestone
node .kimi/update_plan.cjs P2.3 done "Packet format: 108b, 8 frames, 4 ch"

# View all device history
cd apps/cli && npx tsx src/core/index.ts --history

# View specific device
cd apps/cli && npx tsx src/core/index.ts --history-device <mac>

# Compare BLE scan with SDK profiles
cd apps/cli && npx tsx src/core/index.ts --sdk-compare

# Validate device with SDK (Python)
cd apps/cli/src/tools/diagnostic && python capsule_sdk_diagnose.py
```

## Status Legend

- `[ ]` todo — not started
- `[~]` wip — in progress
- `[x]` done — completed
- `[!]` blocked — has blocker
- `[?]` deferred — postponed

## Current Focus

Phase P2 (Protocol RE) nearly complete — EEG, MEMS, Resistance decoded. PPG LED activation blocked.
Phase P3 (Multi-device) in progress — 2 devices stable, 3 devices needs watchdog tuning.

## Size Budget

Total `.kimi/` target: **<2000 lines** (~30K tokens).
Current: ~1400 lines. ✅ Within budget.

If growing:
1. Archive old HISTORY to `HISTORY-YYYY-MM.log.md`
2. Move completed CHECKPOINTS to `docs/architecture/`
3. Keep AGENTS.md under 500 lines by moving deep dives to `docs/`

---

*Version: 2026-04-25*
