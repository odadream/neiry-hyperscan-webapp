#!/usr/bin/env python3
"""
Validate ESP32 Bridge LSL Stream
================================
Captures LSL stream from ESP32 bridge and validates:
- Sample rate ~250 Hz
- 4 channels (O1, T3, T4, O2)
- Value range plausible for EEG
- No missing samples (check sequence continuity)

Usage:
    python validate-esp32-lsl.py --duration 30
"""

import sys
import time
import argparse
from collections import defaultdict

try:
    import pylsl
except ImportError:
    print("ERROR: pylsl not installed. Run: pip install pylsl")
    sys.exit(1)


def resolve_esp32_stream(timeout: float = 5.0):
    """Find LSL stream from ESP32 bridge."""
    print(f"[LSL] Resolving EEG streams (timeout {timeout}s)...")
    streams = pylsl.resolve_byprop("type", "EEG", timeout=timeout)
    if not streams:
        print("ERROR: No EEG streams found")
        return None
    for s in streams:
        name = s.name()
        source_id = s.source_id()
        print(f"  Found: {name} (source_id={source_id})")
        if "Neiry" in name or "esp32" in source_id.lower():
            return s
    # Fallback: return first EEG stream
    return streams[0]


def validate_stream(duration_sec: int):
    stream_info = resolve_esp32_stream()
    if stream_info is None:
        sys.exit(1)

    inlet = pylsl.StreamInlet(stream_info)
    inlet.open_stream()
    print(f"[LSL] Opened stream: {stream_info.name()}")
    print(f"[LSL] Channels: {stream_info.channel_count()}, Rate: {stream_info.nominal_srate()} Hz")

    sample_count = 0
    start_time = time.time()
    channel_mins = defaultdict(lambda: float('inf'))
    channel_maxs = defaultdict(lambda: float('-inf'))
    timestamps = []

    print(f"[CAPTURE] Recording for {duration_sec} seconds...")
    try:
        while time.time() - start_time < duration_sec:
            sample, timestamp = inlet.pull_sample(timeout=1.0)
            if sample is None:
                continue
            sample_count += 1
            timestamps.append(timestamp)
            for i, val in enumerate(sample):
                ch = f"ch{i}"
                channel_mins[ch] = min(channel_mins[ch], val)
                channel_maxs[ch] = max(channel_maxs[ch], val)
    except KeyboardInterrupt:
        print("\n[INTERRUPT] Stopped by user")

    inlet.close_stream()
    actual_duration = time.time() - start_time
    effective_rate = sample_count / actual_duration if actual_duration > 0 else 0

    print("\n" + "=" * 60)
    print("VALIDATION RESULTS")
    print("=" * 60)
    print(f"Duration:       {actual_duration:.1f} s")
    print(f"Total samples:  {sample_count}")
    print(f"Effective rate: {effective_rate:.1f} Hz (target: 250 Hz)")
    print(f"Channels:       {stream_info.channel_count()}")

    ok = True
    if abs(effective_rate - 250) > 25:
        print(f"  [FAIL] Sample rate off by >10%")
        ok = False
    else:
        print(f"  [PASS] Sample rate within tolerance")

    if stream_info.channel_count() != 4:
        print(f"  [FAIL] Expected 4 channels, got {stream_info.channel_count()}")
        ok = False
    else:
        print(f"  [PASS] Channel count correct")

    print("Channel value ranges:")
    for ch in sorted(channel_mins.keys()):
        minv = channel_mins[ch]
        maxv = channel_maxs[ch]
        span = maxv - minv
        # After scaling to µV (gain=16), typical EEG span is ~50-500 µV,
        # but artifacts/noise can reach ~150 mV (150_000 µV) peak-to-peak.
        status = "PASS" if span > 10 and span < 300_000 else "WARN"
        print(f"  {ch}: {minv:8.1f} .. {maxv:8.1f} µV  [{status}]")
        if status == "WARN":
            ok = False

    if timestamps:
        gaps = []
        for i in range(1, len(timestamps)):
            dt = timestamps[i] - timestamps[i - 1]
            if dt > 0.015:  # > 15ms gap at 250Hz
                gaps.append((i, dt))
        if gaps:
            print(f"  [WARN] Found {len(gaps)} gaps > 15ms")
            for idx, dt in gaps[:5]:
                print(f"      gap {dt*1000:.1f} ms at sample {idx}")
        else:
            print(f"  [PASS] No significant gaps detected")

    print("=" * 60)
    if ok:
        print("OVERALL: PASS")
        return 0
    else:
        print("OVERALL: FAIL")
        return 1


def main():
    parser = argparse.ArgumentParser(description="Validate ESP32 Bridge LSL stream")
    parser.add_argument("--duration", type=int, default=30, help="Capture duration in seconds")
    args = parser.parse_args()
    sys.exit(validate_stream(args.duration))


if __name__ == "__main__":
    main()
