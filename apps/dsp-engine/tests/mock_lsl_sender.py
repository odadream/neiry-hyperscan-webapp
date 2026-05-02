"""Send SDK EEG data as LSL stream for DSP Engine validation.

Usage:
    python mock_lsl_sender.py ../../var/validation/sdk_dev5_60s.csv --name "Neiry-c1:b9:9b:4e:88:70"
"""
import argparse
import csv
import sys
import time
from pathlib import Path

import numpy as np
from pylsl import StreamInfo, StreamOutlet


def load_sdk_raw(path: str):
    """Load SDK CSV and return raw EEG data."""
    print(f"[LOAD] {path}")
    with open(path, "r", encoding="utf-8") as f:
        reader = csv.reader(f)
        header = next(reader)

    header = [h.lstrip('\ufeff').strip() for h in header]
    raw_cols = []
    for i, h in enumerate(header):
        if h.startswith("raw_"):
            raw_cols.append((i, h.replace("raw_", "")))

    data = {name: [] for _, name in raw_cols}
    timestamps = []

    with open(path, "r", encoding="utf-8") as f:
        reader = csv.reader(f)
        next(reader)
        for row in reader:
            if not row:
                continue
            try:
                ts = float(row[0])
                timestamps.append(ts)
                for col_idx, name in raw_cols:
                    val = float(row[col_idx]) if col_idx < len(row) else 0.0
                    data[name].append(val)
            except (ValueError, IndexError):
                continue

    n = len(timestamps)
    print(f"  Loaded {n} samples, ~{(timestamps[-1]-timestamps[0])/1000:.1f}s")
    # Convert to (n_samples, n_channels) array
    ch_names = [n for _, n in raw_cols]
    arr = np.column_stack([data[name] for name in ch_names])
    return timestamps, arr, ch_names


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("csv", help="SDK CSV file")
    parser.add_argument("--name", default="Neiry-c1:b9:9b:4e:88:70", help="LSL stream name")
    parser.add_argument("--fs", type=float, default=250.0, help="Sample rate")
    parser.add_argument("--chunk", type=int, default=10, help="Samples per chunk")
    parser.add_argument("--speed", type=float, default=1.0, help="Playback speed multiplier")
    args = parser.parse_args()

    timestamps, data, ch_names = load_sdk_raw(args.csv)
    n_samples, n_channels = data.shape

    # Create LSL outlet
    info = StreamInfo(
        name=args.name,
        type="EEG",
        channel_count=n_channels,
        nominal_srate=args.fs,
        channel_format="float32",
        source_id=f"mock_{args.name}",
    )
    # Add channel labels
    channels = info.desc().append_child("channels")
    for name in ch_names:
        ch = channels.append_child("channel")
        ch.append_child_value("label", name)
        ch.append_child_value("unit", "microvolts")

    outlet = StreamOutlet(info)
    print(f"[LSL] Created outlet '{args.name}' with {n_channels} channels")
    print(f"[SEND] Streaming {n_samples} samples at {args.fs} Hz, chunk={args.chunk}, speed={args.speed}x")
    print("[SEND] Press Ctrl+C to stop")

    # Calculate inter-sample interval
    dt = 1.0 / args.fs / args.speed

    try:
        i = 0
        while i < n_samples:
            end = min(i + args.chunk, n_samples)
            chunk = data[i:end].astype(np.float32)
            for sample in chunk:
                outlet.push_sample(sample.tolist())
            i = end
            time.sleep(dt * (end - i + args.chunk))
    except KeyboardInterrupt:
        print("\n[STOP] Interrupted by user")

    print("[DONE] Stream finished")


if __name__ == "__main__":
    main()
