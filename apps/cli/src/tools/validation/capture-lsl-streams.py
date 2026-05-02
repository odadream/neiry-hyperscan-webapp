#!/usr/bin/env python3
"""
Capture all EEG LSL streams to CSV with live stats.
Run this while ESP32 bridge and/or CLI are streaming.

Usage:
    python capture-lsl-streams.py --duration 300 --outdir ./capture
"""

import sys
import time
import csv
import argparse
from pathlib import Path
from datetime import datetime
from collections import defaultdict

try:
    import pylsl
except ImportError:
    print("ERROR: pylsl not installed. Run: pip install pylsl")
    sys.exit(1)


def resolve_eeg_streams(timeout: float = 5.0):
    print(f"[LSL] Resolving EEG streams (timeout {timeout}s)...")
    # resolve_streams is more reliable than resolve_byprop on Windows
    streams = pylsl.resolve_streams(timeout)
    eeg_streams = [s for s in streams if s.type() == "EEG"]
    if not eeg_streams:
        print("ERROR: No EEG streams found. Start ESP32 bridge or CLI first.")
        return []
    result = []
    for s in eeg_streams:
        print(f"  -> {s.name()} | {s.channel_count()}ch @ {s.nominal_srate()}Hz | source_id={s.source_id()}")
        result.append(s)
    return result


def capture(duration_sec: int, outdir: Path):
    streams = resolve_eeg_streams()
    if not streams:
        sys.exit(1)

    outdir = Path(outdir)
    outdir.mkdir(parents=True, exist_ok=True)
    timestamp = datetime.now().strftime("%Y%m%d_%H%M%S")

    inlets = []
    writers = {}
    files = {}
    stats = defaultdict(lambda: {"count": 0, "last_ts": 0.0, "start_ts": 0.0, "gaps": 0})

    for s in streams:
        inlet = pylsl.StreamInlet(s)
        inlet.open_stream()
        inlets.append(inlet)
        sid = (s.source_id() or s.name().replace(" ", "_")).replace(":", "-")
        fname = outdir / f"{timestamp}_{sid}.csv"
        f = open(fname, "w", newline="", buffering=1)
        files[sid] = f
        w = csv.writer(f)
        w.writerow(["lsl_time", "sample_idx"] + [f"ch{i}" for i in range(s.channel_count())])
        writers[sid] = w
        print(f"[FILE] {sid} -> {fname}")

    print(f"[CAPTURE] Recording for {duration_sec} seconds... Press Ctrl+C to stop early.")
    start = time.time()
    idx = 0
    next_report = start + 5.0

    try:
        while time.time() - start < duration_sec:
            for inlet in inlets:
                sample, ts = inlet.pull_sample(timeout=0.0)
                if sample is None:
                    continue
                sid = (inlet.info().source_id() or inlet.info().name().replace(" ", "_")).replace(":", "-")
                w = writers[sid]
                w.writerow([f"{ts:.6f}", idx] + [f"{v:.3f}" for v in sample])
                st = stats[sid]
                st["count"] += 1
                if st["start_ts"] == 0:
                    st["start_ts"] = ts
                if st["last_ts"] > 0 and (ts - st["last_ts"]) > 0.015:
                    st["gaps"] += 1
                st["last_ts"] = ts
                idx += 1

            if time.time() >= next_report:
                elapsed = time.time() - start
                for sid, st in stats.items():
                    rate = st["count"] / elapsed if elapsed > 0 else 0
                    print(f"  [{sid}] {st['count']:6d} samples | {rate:6.1f} Hz | gaps: {st['gaps']}")
                next_report += 5.0

            time.sleep(0.001)
    except KeyboardInterrupt:
        print("\n[INTERRUPT] Stopping...")

    elapsed = time.time() - start
    for inlet in inlets:
        inlet.close_stream()
    for f in files.values():
        f.close()

    print("\n" + "=" * 60)
    print("SUMMARY")
    print("=" * 60)
    for sid, st in stats.items():
        rate = st["count"] / elapsed if elapsed > 0 else 0
        duration_lsl = st["last_ts"] - st["start_ts"] if st["start_ts"] > 0 else 0
        print(f"{sid}:")
        print(f"  Samples:   {st['count']}")
        print(f"  Duration:  {duration_lsl:.1f} s (wall: {elapsed:.1f} s)")
        print(f"  Avg rate:  {rate:.1f} Hz")
        print(f"  Gaps:      {st['gaps']}")
    print("=" * 60)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--duration", type=int, default=300, help="Capture duration in seconds")
    parser.add_argument("--outdir", type=str, default="var/captures", help="Output directory")
    args = parser.parse_args()
    capture(args.duration, Path(args.outdir))


if __name__ == "__main__":
    main()
