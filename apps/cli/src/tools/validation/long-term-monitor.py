#!/usr/bin/env python3
"""
Long-term LSL stream monitor.
Tracks sample rate stability, packet loss, value drift, and reconnects.

Usage:
    python long-term-monitor.py --source esp32 --duration 1800
"""

import sys
import time
import argparse
from collections import deque
from datetime import datetime

try:
    import pylsl
    import numpy as np
except ImportError:
    print("ERROR: Install dependencies: pip install pylsl numpy")
    sys.exit(1)


def find_stream(source_id: str, timeout: float = 5.0):
    streams = pylsl.resolve_byprop("type", "EEG", timeout=timeout)
    for s in streams:
        sid = s.source_id() or ""
        if source_id.lower() in sid.lower() or source_id.lower() in s.name().lower():
            return s
    if streams:
        print(f"[WARN] Source '{source_id}' not found, using first EEG stream: {streams[0].name()}")
        return streams[0]
    return None


def monitor(source_id: str, duration_sec: int):
    stream = find_stream(source_id)
    if not stream:
        print("ERROR: No EEG stream found")
        sys.exit(1)

    inlet = pylsl.StreamInlet(stream)
    inlet.open_stream()
    print(f"[MONITOR] Stream: {stream.name()} | {stream.channel_count()}ch @ {stream.nominal_srate()}Hz")
    print(f"[MONITOR] Monitoring for {duration_sec} seconds...")

    window = deque(maxlen=2500)  # 10 seconds at 250 Hz
    start = time.time()
    next_report = start + 10.0
    total_samples = 0
    reconnects = 0
    last_ts = 0.0
    max_gap = 0.0
    gap_count = 0
    channel_stats = {i: {"min": float('inf'), "max": float('-inf'), "sum": 0.0, "sumsq": 0.0} for i in range(stream.channel_count())}

    try:
        while time.time() - start < duration_sec:
            sample, ts = inlet.pull_sample(timeout=1.0)
            if sample is None:
                # Possible disconnect
                reconnects += 1
                print(f"  [{datetime.now().strftime('%H:%M:%S')}] No data (possible disconnect)")
                # Try to reconnect
                inlet.close_stream()
                time.sleep(2.0)
                streams = pylsl.resolve_byprop("type", "EEG", timeout=5.0)
                for s in streams:
                    if (source_id.lower() in (s.source_id() or "").lower() or
                        source_id.lower() in s.name().lower()):
                        inlet = pylsl.StreamInlet(s)
                        inlet.open_stream()
                        print(f"  [{datetime.now().strftime('%H:%M:%S')}] Reconnected")
                        break
                continue

            total_samples += 1
            if last_ts > 0:
                dt = ts - last_ts
                if dt > 0.015:
                    gap_count += 1
                    if dt > max_gap:
                        max_gap = dt
            last_ts = ts

            window.append(sample)
            for i, val in enumerate(sample):
                ch = channel_stats[i]
                ch["min"] = min(ch["min"], val)
                ch["max"] = max(ch["max"], val)
                ch["sum"] += val
                ch["sumsq"] += val * val

            if time.time() >= next_report:
                elapsed = time.time() - start
                rate = total_samples / elapsed
                print(f"\n[{datetime.now().strftime('%H:%M:%S')}] {elapsed/60:.1f} min elapsed")
                print(f"  Total samples: {total_samples} | Rate: {rate:.1f} Hz")
                print(f"  Gaps: {gap_count} | Max gap: {max_gap*1000:.1f} ms | Reconnects: {reconnects}")
                if len(window) > 100:
                    arr = np.array(window)
                    for i in range(stream.channel_count()):
                        std = np.std(arr[:, i])
                        print(f"  ch{i}: std={std:.2f} µV | range=[{channel_stats[i]['min']:.1f}, {channel_stats[i]['max']:.1f}]")
                next_report += 10.0

    except KeyboardInterrupt:
        print("\n[INTERRUPT]")

    inlet.close_stream()
    elapsed = time.time() - start
    print("\n" + "=" * 60)
    print("FINAL REPORT")
    print("=" * 60)
    print(f"Duration:       {elapsed/60:.1f} min")
    print(f"Total samples:  {total_samples}")
    print(f"Avg rate:       {total_samples/elapsed:.1f} Hz")
    print(f"Gaps:           {gap_count}")
    print(f"Max gap:        {max_gap*1000:.1f} ms")
    print(f"Reconnects:     {reconnects}")
    for i in range(stream.channel_count()):
        ch = channel_stats[i]
        n = total_samples
        mean = ch["sum"] / n if n > 0 else 0
        std = (ch["sumsq"] / n - mean**2) ** 0.5 if n > 0 else 0
        print(f"ch{i}: mean={mean:.2f} std={std:.2f} range=[{ch['min']:.1f}, {ch['max']:.1f}]")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--source", type=str, default="esp32", help="Source ID substring to match")
    parser.add_argument("--duration", type=int, default=1800, help="Monitor duration in seconds")
    args = parser.parse_args()
    monitor(args.source, args.duration)


if __name__ == "__main__":
    main()
