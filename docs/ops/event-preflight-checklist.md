# Event Preflight Checklist

> Лабораторный стенд и пошаговый запуск по слоям: **[`lab-pipeline-runbook.md`](lab-pipeline-runbook.md)**. Этот файл — дополнительный чеклист перед **событием/площадкой** (T-24h и т.д.).

## T-24h

- [ ] Verify deployed version and config hashes.
- [ ] Validate fallback mode toggles.
- [ ] Run connection smoke test with synthetic clients.
- [ ] Charge all headbands to 50%+.
- [ ] Verify pairing/bonding for target adapters.

## T-2h

- [ ] Confirm observability dashboards and alerts are active.
- [ ] Verify operator access and escalation contacts.
- [ ] Validate time synchronization across core hosts.
- [ ] Run `npx tsx apps/cli/src/core/index.ts --diagnose`.
- [ ] Test LSL stream discovery: `python -c "import pylsl; print([s.name() for s in pylsl.resolve_streams(2)])"`.

## T-15m

- [ ] Confirm current RF/noise baseline metrics.
- [ ] Enable incident evidence capture path.
- [ ] Announce ready state to stage operations.
- [ ] Verify all devices show green solid LED (streaming).

## Quick Verification Commands

```bash
# Check CLI status
cd apps/cli
npx tsx src/core/index.ts --status

# Check LSL streams
python -c "import pylsl; streams = pylsl.resolve_streams(2); print(f'Found {len(streams)} streams: {[s.name() for s in streams]}')"

# Check OSC flow
python -c "
from pythonosc.dispatcher import Dispatcher
from pythonosc.osc_server import BlockingOSCUDPServer
d = Dispatcher(); d.map('*', lambda addr, *args: print(f'{addr}: {args}'))
BlockingOSCUDPServer(('0.0.0.0', 7002), d).serve_forever()
"
```

---

*Updated: 2026-04-25*
