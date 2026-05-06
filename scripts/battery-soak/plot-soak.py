#!/usr/bin/env python3
"""Build discharge/soak CSV and optional matplotlib chart from soak logs.

Inputs:
  - gateway.ndjson   (gateway-soak-logger.cjs output)
  - fleet-health.jsonl (one JSON object per line: { iso, health | error })

Outputs in --out-dir:
  - soak_summary.csv      (joined timeline, packets delta per interval)
  - soak_discharge.png    (optional, requires matplotlib)

Example:
  python scripts/battery-soak/plot-soak.py ^
    --gateway var/logs/battery-soak/soak_run/gateway.ndjson ^
    --fleet var/logs/battery-soak/soak_run/fleet-health.jsonl ^
    --out-dir var/logs/battery-soak/soak_run
"""
from __future__ import annotations

import argparse
import csv
import json
from collections import defaultdict
from datetime import datetime
from pathlib import Path
from typing import Any


def parse_iso(ts: str) -> float | None:
    try:
        if ts.endswith('Z'):
            ts = ts[:-1] + '+00:00'
        return datetime.fromisoformat(ts).timestamp()
    except Exception:
        return None


def load_gateway_ndjson(path: Path) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    if not path.is_file():
        return rows
    for line in path.read_text(encoding='utf-8').splitlines():
        line = line.strip()
        if not line:
            continue
        try:
            row = json.loads(line)
        except json.JSONDecodeError:
            continue
        iso = row.get('iso')
        if not iso:
            continue
        ts = parse_iso(iso)
        if ts is None:
            continue
        msg = row.get('msg') or row.get('raw') or {}
        if not isinstance(msg, dict):
            continue
        t = msg.get('type')
        if t == 'device.stats':
            did = str(msg.get('deviceId', '')).lower()
            pkt = msg.get('packetsReceived')
            if did and isinstance(pkt, (int, float)):
                rows.append(
                    {'t': ts, 'device_id': did, 'packets_received': float(pkt)},
                )
        elif t == 'device.state':
            rows.append(
                {
                    't': ts,
                    'device_id': str(msg.get('deviceId', '')).lower(),
                    'state_event': msg.get('state'),
                },
            )
        elif t == 'device.battery':
            lvl = msg.get('level')
            rows.append(
                {
                    't': ts,
                    'device_id': str(msg.get('deviceId', '')).lower(),
                    'battery': float(lvl) if isinstance(lvl, (int, float)) else lvl,
                },
            )
        elif t == '_ws_error':
            rows.append({'t': ts, 'gateway_error': msg.get('message')})
        elif t == 'esp32.event':
            evt = msg.get('event')
            if isinstance(evt, dict) and evt.get('type'):
                rows.append(
                    {
                        't': ts,
                        'esp_event': evt.get('type'),
                        'device_id': (
                            evt.get('deviceMac', '') or evt.get('deviceId', '')
                        ).lower(),
                    },
                )
    rows.sort(key=lambda r: r['t'])
    return rows


def load_fleet_health(path: Path) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    if not path.is_file():
        return out
    for line in path.read_text(encoding='utf-8').splitlines():
        line = line.strip()
        if not line:
            continue
        try:
            blob = json.loads(line)
        except json.JSONDecodeError:
            continue
        ts = parse_iso(str(blob.get('iso', '')))
        if ts is None:
            continue
        if blob.get('ok') and blob.get('health'):
            h = blob['health']
            total = sum(
                int(m.get('status', {}).get('connected', 0) or 0)
                for m in h.get('modules', [])
                if isinstance(m, dict)
            )
            pkt = sum(
                float(m.get('status', {}).get('packets', 0) or 0)
                for m in h.get('modules', [])
                if isinstance(m, dict)
            )
            out.append({'t': ts, 'fleet_connected': total, 'fleet_packets_sum': pkt})
        else:
            out.append({'t': ts, 'fleet_error': blob.get('error', 'fail')})
    out.sort(key=lambda r: r['t'])
    return out


def build_csv(rows: list[dict[str, Any]], fleet: list[dict[str, Any]], dest: Path) -> None:
    last_pkt: dict[str, float] = {}
    deltas: defaultdict[float, defaultdict[str, float]] = defaultdict(lambda: defaultdict(float))

    for r in rows:
        did = r.get('device_id', '')
        if r.get('packets_received') is not None and did:
            t = round(r['t'] / 60.0) * 60
            prv = last_pkt.get(did)
            cur = float(r['packets_received'])
            if prv is not None:
                deltas[t][did] = max(cur - prv, deltas[t][did])
            last_pkt[did] = cur

    with dest.open('w', newline='', encoding='utf8') as f:
        w = csv.writer(f)
        w.writerow(
            [
                'minute_epoch',
                'fleet_connected',
                'fleet_packets_sum',
                'notes',
            ],
        )
        fleet_by_min = {(round(fr['t'] / 60) * 60): fr for fr in fleet}
        all_minutes = sorted(set(deltas.keys()) | set(fleet_by_min.keys()))
        for mn in all_minutes:
            fr = fleet_by_min.get(mn, {})
            note_parts = []
            for did, dv in sorted(deltas.get(mn, {}).items()):
                note_parts.append(f'{did[:8]}.. dPackets~{dv:.0f}')
            w.writerow(
                [
                    int(mn),
                    fr.get('fleet_connected', ''),
                    fr.get('fleet_packets_sum', ''),
                    '; '.join(note_parts),
                ],
            )


def try_plot(summary_csv: Path, png_out: Path) -> bool:
    try:
        import matplotlib.dates as mdates  # noqa: PLC0415
        import matplotlib.pyplot as plt  # noqa: PLC0415
        from datetime import datetime as DT  # noqa: PLC0415
    except ImportError:
        return False

    xs: list[float] = []
    y_conn: list[float] = []
    with summary_csv.open(newline='', encoding='utf8') as f:
        rdr = csv.DictReader(f)
        for row in rdr:
            if not row.get('minute_epoch'):
                continue
            xs.append(float(row['minute_epoch']))
            fc = row.get('fleet_connected', '')
            y_conn.append(float(fc) if fc != '' else float('nan'))

    if len(xs) < 2:
        return False

    fig, ax = plt.subplots(figsize=(11, 4), dpi=120)
    xdt = [DT.utcfromtimestamp(t) for t in xs]
    ax.plot(xdt, y_conn, marker='.', label='Fleet connected headsets')
    ax.set_title('Battery soak — Fleet connected count (disconnect ≈ depleted/off)')
    ax.set_ylabel('connected')
    ax.xaxis.set_major_formatter(mdates.DateFormatter('%m-%d %H:%M'))
    fig.autofmt_xdate()
    ax.legend()
    ax.grid(True, alpha=0.3)
    fig.tight_layout()
    png_out.parent.mkdir(parents=True, exist_ok=True)
    fig.savefig(png_out)
    plt.close(fig)
    return True


def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument('--gateway', type=Path, required=True)
    p.add_argument('--fleet', type=Path, required=True)
    p.add_argument('--out-dir', type=Path, required=True)
    args = p.parse_args()

    rows = load_gateway_ndjson(args.gateway)
    fleet = load_fleet_health(args.fleet)
    args.out_dir.mkdir(parents=True, exist_ok=True)
    csv_path = args.out_dir / 'soak_summary.csv'
    build_csv(rows, fleet, csv_path)
    png = args.out_dir / 'soak_discharge.png'
    if try_plot(csv_path, png):
        print(csv_path)
        print(png)
    else:
        print(csv_path)
        print('matplotlib not installed; omitted PNG. pip install matplotlib')


if __name__ == '__main__':
    main()
