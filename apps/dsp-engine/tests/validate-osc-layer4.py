"""Layer 4: passive OSC validation on a tap port (e.g. splitter forward 17000).

Expects DSP bundle_mode output: OSC bundles with /neiry/<id>/{theta,alpha,beta,gamma},
optional /neiry/status/..., /neiry/sync/..., /neiry/all/...

Exit 0 if assertions pass; writes JSON summary to --out if set.
"""
from __future__ import annotations

import argparse
import json
import math
import re
import socket
import sys
import time
from collections import defaultdict
from typing import Any, DefaultDict, Dict, List, Optional, Set, Tuple

from pythonosc.osc_message import OscMessage

BUNDLE_PREFIX = b"#bundle\x00"

BP_RE = re.compile(r"^/neiry/([^/]+)/(theta|alpha|beta|gamma)$")
STATUS_RE = re.compile(
    r"^/neiry/status/([^/]+)/(connected|streaming|battery|packet_loss_percent|packets_received|sample_rate)$"
)
SYNC_RE = re.compile(r"^/neiry/sync/([^/]+)/([^/]+)/([^/]+)$")
ALL_RE = re.compile(r"^/neiry/all/(theta|alpha|beta|gamma)$")


def parse_bundle_datagram(data: bytes) -> List[Tuple[str, List[Any]]]:
    """Return list of (address, args) from one OSC bundle datagram."""
    if not data.startswith(BUNDLE_PREFIX):
        return []
    out: List[Tuple[str, List[Any]]] = []
    offset = 16
    while offset + 4 <= len(data):
        size = int.from_bytes(data[offset : offset + 4], "big")
        offset += 4
        if size < 0 or offset + size > len(data):
            break
        raw = data[offset : offset + size]
        offset += size
        try:
            msg = OscMessage(raw)
            out.append((msg.address, list(msg.params)))
        except Exception:
            continue
    return out


def main() -> int:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--host", default="127.0.0.1")
    p.add_argument("--port", type=int, default=17000)
    p.add_argument("--duration", type=float, default=30.0)
    p.add_argument("--warmup", type=float, default=1.0)
    p.add_argument("--min-rate", type=float, default=25.0, help="Min OSC bundle datagrams/sec")
    p.add_argument("--min-devices", type=int, default=9, help="Min distinct /neiry/<id> bandpower devices (excl. all)")
    p.add_argument(
        "--require-metric",
        default="",
        help="If set (e.g. rhythm_match), fail unless at least one /neiry/sync/... sample uses this metric",
    )
    p.add_argument("--out", type=str, default="", help="Write JSON report to this path")
    args = p.parse_args()

    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        sock.bind((args.host, args.port))
    except OSError as exc:
        print(json.dumps({"ok": False, "error": f"bind {args.host}:{args.port}: {exc}"}))
        return 2
    sock.settimeout(0.25)

    bundle_dgrams = 0
    non_bundle = 0
    total_bytes = 0
    band_counts: DefaultDict[str, DefaultDict[str, int]] = defaultdict(lambda: defaultdict(int))
    band_last: DefaultDict[str, Dict[str, float]] = defaultdict(dict)
    band_max_abs: DefaultDict[str, DefaultDict[str, float]] = defaultdict(lambda: defaultdict(float))
    status_last: Dict[str, Dict[str, float]] = {}
    sync_samples: List[Dict[str, Any]] = []
    all_band_counts: DefaultDict[str, int] = defaultdict(int)

    t0 = time.monotonic()
    measure_start = t0 + args.warmup
    deadline = t0 + args.duration + args.warmup

    while time.monotonic() < deadline:
        try:
            data, _addr = sock.recvfrom(65535)
        except socket.timeout:
            continue
        now = time.monotonic()
        if now < measure_start:
            continue
        total_bytes += len(data)
        if data.startswith(BUNDLE_PREFIX):
            bundle_dgrams += 1
            for addr, params in parse_bundle_datagram(data):
                m = BP_RE.match(addr)
                if m:
                    dev, band = m.group(1), m.group(2)
                    if dev == "all":
                        all_band_counts[band] += 1
                        continue
                    v = params[0] if params else None
                    if isinstance(v, (int, float)) and not isinstance(v, bool):
                        fv = float(v)
                        band_counts[dev][band] += 1
                        band_last[dev][band] = fv
                        ax = abs(fv)
                        if ax > band_max_abs[dev][band]:
                            band_max_abs[dev][band] = ax
                    continue
                sm = STATUS_RE.match(addr)
                if sm:
                    dev, key = sm.group(1), sm.group(2)
                    v = params[0] if params else None
                    if isinstance(v, (int, float)) and not isinstance(v, bool):
                        status_last.setdefault(dev, {})[key] = float(v)
                    continue
                ym = SYNC_RE.match(addr)
                if ym:
                    v = params[0] if params else None
                    if isinstance(v, (int, float)) and not isinstance(v, bool):
                        sync_samples.append(
                            {
                                "pair": ym.group(1),
                                "metric": ym.group(2),
                                "band": ym.group(3),
                                "v": float(v),
                            }
                        )
                    continue
                am = ALL_RE.match(addr)
                if am:
                    all_band_counts[am.group(1)] += 1
        else:
            non_bundle += 1

    sock.close()

    measure_sec = max(args.duration, 1e-6)
    bundle_rate = bundle_dgrams / measure_sec

    bp_devices: Set[str] = {d for d in band_counts if d != "all"}
    distinct = len(bp_devices)

    metrics_seen: Set[str] = {s["metric"] for s in sync_samples if isinstance(s.get("metric"), str)}
    rhythm_match_samples = sum(1 for s in sync_samples if s.get("metric") == "rhythm_match")
    require_metric = str(args.require_metric or "").strip()
    require_metric_ok = True if not require_metric else rhythm_match_samples > 0

    devices_report: Dict[str, Any] = {}
    bands_complete = True
    sanity_ok = True
    eps = 1e-12

    for dev in sorted(bp_devices):
        bc = band_counts[dev]
        bl = band_last[dev]
        have = {b: bc.get(b, 0) for b in ("theta", "alpha", "beta", "gamma")}
        if any(have[b] < 1 for b in have):
            bands_complete = False
        vals = [bl.get("theta"), bl.get("alpha"), bl.get("beta"), bl.get("gamma")]
        finite = all(isinstance(x, float) and math.isfinite(x) for x in vals)
        if not finite:
            sanity_ok = False
        mx = band_max_abs[dev]
        saw_signal = (
            finite
            and sum(mx.get(b, 0.0) for b in ("theta", "alpha", "beta", "gamma")) > eps
        )
        if finite and not saw_signal:
            sanity_ok = False
        devices_report[dev] = {
            "band_updates": dict(bc),
            "last": {k: bl.get(k) for k in ("theta", "alpha", "beta", "gamma")},
            "max_abs": {k: mx.get(k, 0.0) for k in ("theta", "alpha", "beta", "gamma")},
            "finite": finite,
            "saw_nonzero_in_window": saw_signal,
        }

    rate_ok = bundle_rate >= args.min_rate
    count_ok = distinct >= args.min_devices
    pass_all = (
        rate_ok
        and count_ok
        and bands_complete
        and sanity_ok
        and distinct > 0
        and require_metric_ok
    )

    report: Dict[str, Any] = {
        "ok": pass_all,
        "host": args.host,
        "port": args.port,
        "duration_sec": args.duration,
        "warmup_sec": args.warmup,
        "bundle_datagrams": bundle_dgrams,
        "non_bundle_datagrams": non_bundle,
        "total_bytes": total_bytes,
        "bundle_rate_hz": round(bundle_rate, 3),
        "min_rate_hz": args.min_rate,
        "rate_ok": rate_ok,
        "distinct_bandpower_devices": distinct,
        "min_devices": args.min_devices,
        "count_ok": count_ok,
        "bands_per_device_complete": bands_complete,
        "value_sanity_ok": sanity_ok,
        "devices": devices_report,
        "all_band_message_counts": dict(all_band_counts),
        "status_devices_sampled": len(status_last),
        "sync_samples": len(sync_samples),
        "sync_metrics_seen": sorted(metrics_seen),
        "rhythm_match_samples": rhythm_match_samples,
        "require_metric": require_metric,
        "require_metric_ok": require_metric_ok,
        "assertions": {
            "bundle_rate": rate_ok,
            "min_devices": count_ok,
            "four_bands_each": bands_complete,
            "finite_nonzero_last": sanity_ok,
            "require_metric": require_metric_ok,
        },
    }

    text = json.dumps(report, indent=2)
    print(text)
    if args.out:
        from pathlib import Path

        Path(args.out).parent.mkdir(parents=True, exist_ok=True)
        Path(args.out).write_text(text, encoding="utf-8")

    return 0 if pass_all else 1


if __name__ == "__main__":
    sys.exit(main())
