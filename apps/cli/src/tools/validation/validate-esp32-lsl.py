#!/usr/bin/env python3
"""
Validate ESP32 Bridge LSL Streams (Multi-Stream)
=================================================
Captures ALL LSL streams from ESP32 bridge(s) and validates each:
- Sample rate ~250 Hz
- 4 channels (O1, T3, T4, O2)
- Value range plausible for EEG
- Gap detection

Usage:
    python validate-esp32-lsl.py --duration 30
    python validate-esp32-lsl.py --duration 30 --name-pattern "Neiry-m1-*"
    python validate-esp32-lsl.py --duration 30 --min-streams 3   # E0 gate (1 ESP x 3)
"""

import sys
import time
import argparse
from collections import defaultdict
from typing import Optional

try:
    import pylsl
except ImportError:
    print("ERROR: pylsl not installed. Run: pip install pylsl")
    sys.exit(1)


def resolve_all_neiry_streams(timeout: float = 5.0, name_pattern: str = None):
    """Find all LSL streams from ESP32 bridge(s)."""
    print(f"[LSL] Resolving EEG streams (timeout {timeout}s)...")
    streams = pylsl.resolve_streams(timeout)
    eeg_streams = [s for s in streams if s.type() == "EEG"]
    
    if not eeg_streams:
        print("ERROR: No EEG streams found")
        return []
    
    neiry_streams = []
    for s in eeg_streams:
        name = s.name()
        source_id = s.source_id()
        print(f"  Found: {name} (source_id={source_id})")
        if "Neiry" in name:
            if name_pattern is None or name_pattern.lower() in name.lower():
                neiry_streams.append(s)
    
    if not neiry_streams:
        print("WARNING: No Neiry streams matched. Using all EEG streams.")
        return eeg_streams
    
    return neiry_streams


def validate_single_stream(stream_info, duration_sec: int):
    """Validate one LSL stream. Returns (ok, stats_dict)."""
    inlet = pylsl.StreamInlet(stream_info)
    inlet.open_stream()
    
    sample_count = 0
    start_time = time.time()
    channel_mins = defaultdict(lambda: float('inf'))
    channel_maxs = defaultdict(lambda: float('-inf'))
    timestamps = []
    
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
        pass
    
    inlet.close_stream()
    actual_duration = time.time() - start_time
    effective_rate = sample_count / actual_duration if actual_duration > 0 else 0
    
    # Gap analysis
    gaps = []
    for i in range(1, len(timestamps)):
        dt = timestamps[i] - timestamps[i - 1]
        if dt > 0.015:  # > 15ms gap at 250Hz
            gaps.append(dt)
    
    # Check channel spans
    ok = True
    if abs(effective_rate - 250) > 25:
        ok = False
    if stream_info.channel_count() != 4:
        ok = False
    
    return ok, {
        'name': stream_info.name(),
        'duration': actual_duration,
        'samples': sample_count,
        'rate': effective_rate,
        'channels': stream_info.channel_count(),
        'gaps': len(gaps),
        'max_gap_ms': max(gaps) * 1000 if gaps else 0,
        'channel_mins': dict(channel_mins),
        'channel_maxs': dict(channel_maxs),
    }


def validate_all_streams(
    duration_sec: int,
    name_pattern: str = None,
    min_streams: Optional[int] = None,
    max_gaps: Optional[int] = None,
    strict_amplitude: bool = False,
):
    stream_infos = resolve_all_neiry_streams(name_pattern=name_pattern)
    if not stream_infos:
        return 1

    if min_streams is not None and len(stream_infos) < min_streams:
        print(
            f"ERROR: Expected at least {min_streams} Neiry EEG stream(s), "
            f"resolved {len(stream_infos)}. Start bridge + 3 headbands (or adjust --name-pattern)."
        )
        return 1
    
    print(f"\n[CAPTURE] Recording {len(stream_infos)} stream(s) for {duration_sec} seconds...")
    
    results = []
    for info in stream_infos:
        print(f"  -> Capturing {info.name()}...")
        ok, stats = validate_single_stream(info, duration_sec)
        results.append((ok, stats))
    
    print("\n" + "=" * 60)
    print("VALIDATION RESULTS")
    print("=" * 60)
    
    all_ok = True
    for ok, stats in results:
        print(f"\nStream: {stats['name']}")
        print(f"  Duration:       {stats['duration']:.1f} s")
        print(f"  Total samples:  {stats['samples']}")
        print(f"  Effective rate: {stats['rate']:.1f} Hz (target: 250 Hz)")
        print(f"  Channels:       {stats['channels']}")
        print(f"  Gaps > 15ms:    {stats['gaps']} (max: {stats['max_gap_ms']:.1f} ms)")
        
        if abs(stats['rate'] - 250) > 25:
            print(f"  [FAIL] Sample rate off by >10%")
            all_ok = False
        else:
            print(f"  [PASS] Sample rate within tolerance")
        
        if stats['channels'] != 4:
            print(f"  [FAIL] Expected 4 channels, got {stats['channels']}")
            all_ok = False
        else:
            print(f"  [PASS] Channel count correct")
        
        print("  Channel value ranges:")
        for ch in sorted(stats['channel_mins'].keys()):
            minv = stats['channel_mins'][ch]
            maxv = stats['channel_maxs'][ch]
            span = maxv - minv
            status = "PASS" if span > 10 and span < 300_000 else "WARN"
            print(f"    {ch}: {minv:8.1f} .. {maxv:8.1f} µV  [{status}]")
            # Quiet channels are common on real hardware; E0 gate keys off rate + ch count.
            if strict_amplitude and status == "WARN":
                all_ok = False
        
        if stats['gaps'] > 0:
            print(f"  [WARN] {stats['gaps']} gaps detected")
            if max_gaps is not None and stats['gaps'] > max_gaps:
                print(f"  [FAIL] Gaps {stats['gaps']} exceed --max-gaps={max_gaps}")
                all_ok = False
        else:
            print(f"  [PASS] No significant gaps")
    
    print("\n" + "=" * 60)
    if all_ok:
        print(f"OVERALL: PASS ({len(results)} stream(s))")
        return 0
    else:
        print(f"OVERALL: FAIL ({len(results)} stream(s))")
        return 1


def main():
    parser = argparse.ArgumentParser(description="Validate ESP32 Bridge LSL streams (multi-stream)")
    parser.add_argument("--duration", type=int, default=30, help="Capture duration in seconds")
    parser.add_argument("--name-pattern", type=str, default=None, help="Filter streams by name pattern (e.g. 'Neiry-m1-*')")
    parser.add_argument(
        "--min-streams",
        type=int,
        default=None,
        help="Exit 1 if fewer Neiry EEG streams are resolved (E0: use 3 for one ESP x three slots)",
    )
    parser.add_argument(
        "--max-gaps",
        type=int,
        default=None,
        help="Exit 1 if any stream exceeds this count of >15ms inter-sample gaps (optional strict gate)",
    )
    parser.add_argument(
        "--strict-amplitude",
        action="store_true",
        help="Fail if any channel span is outside the heuristic band (legacy; default is warn-only)",
    )
    args = parser.parse_args()
    sys.exit(
        validate_all_streams(
            args.duration,
            args.name_pattern,
            min_streams=args.min_streams,
            max_gaps=args.max_gaps,
            strict_amplitude=args.strict_amplitude,
        )
    )


if __name__ == "__main__":
    main()
