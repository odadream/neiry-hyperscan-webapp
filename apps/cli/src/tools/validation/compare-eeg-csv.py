"""
Compare two EEG CSV recordings (SDK vs CLI/LSL/ESP32).

Usage:
    python compare-eeg-csv.py sdk_eeg.csv cli_eeg.csv
    python compare-eeg-csv.py sdk_eeg.csv cli_eeg.csv --plot
"""
import argparse
import csv
import sys
from pathlib import Path
from typing import Any

import numpy as np


def load_csv(path: str) -> dict[str, Any]:
    """Load EEG CSV and return structured data.
    Supports both wide format (one row = all channels) and long format (one row = one channel).
    """
    print(f"[LOAD] {path}")
    with open(path, "r", encoding="utf-8") as f:
        reader = csv.reader(f)
        header = next(reader)

    # Strip BOM and whitespace from header names
    header = [h.lstrip('\ufeff').strip() for h in header]
    hl = [h.lower() for h in header]

    # Detect format: wide vs long
    is_long = "channel" in hl and "value_uv" in hl
    is_wide = not is_long

    if is_wide:
        return _load_wide_csv(path, header, hl)
    else:
        return _load_long_csv(path, header, hl)


def _load_wide_csv(path: str, header: list[str], hl: list[str]) -> dict[str, Any]:
    ts_col = None
    raw_cols = []
    proc_cols = []
    other_cols = []

    for i, h in enumerate(hl):
        if h in ("timestamp_ms", "timestamp_lsl", "lsl_time", "timestamp", "ts"):
            ts_col = i
        elif h.startswith("raw_") or h.startswith("sdk_raw_"):
            raw_cols.append((i, header[i]))
        elif h.startswith("proc_") or h.startswith("sdk_proc_"):
            proc_cols.append((i, header[i]))
        else:
            other_cols.append((i, header[i]))

    # For non-SDK files, treat all numeric columns as data
    if not raw_cols and not proc_cols and other_cols:
        data_cols = other_cols
    else:
        data_cols = raw_cols if raw_cols else proc_cols

    if ts_col is None:
        raise ValueError(f"No timestamp column found in {path}. Header: {header}")
    if not data_cols:
        raise ValueError(f"No data columns found in {path}. Header: {header}")

    timestamps = []
    data = [[] for _ in data_cols]

    with open(path, "r", encoding="utf-8") as f:
        reader = csv.reader(f)
        next(reader)
        for row in reader:
            if len(row) <= ts_col:
                continue
            try:
                ts = float(row[ts_col])
                timestamps.append(ts)
                for idx, (col_i, _) in enumerate(data_cols):
                    val = float(row[col_i]) if col_i < len(row) else 0.0
                    data[idx].append(val)
            except (ValueError, IndexError):
                continue

    timestamps = np.array(timestamps)
    data = np.array(data)
    channel_names = [h for (_, h) in data_cols]

    if timestamps.size > 0:
        if timestamps[0] > 1e9:
            timestamps = timestamps / 1000.0
        t0 = timestamps[0]
        timestamps = timestamps - t0

    print(f"  Wide format: {data.shape[1]} samples, {data.shape[0]} channels: {channel_names}")
    print(f"  Duration: {timestamps[-1]:.2f}s" if timestamps.size > 0 else "  Duration: N/A")

    return {"path": path, "timestamps": timestamps, "data": data, "channels": channel_names, "header": header}


def _load_long_csv(path: str, header: list[str], hl: list[str]) -> dict[str, Any]:
    # Expected: timestamp,device_id,device_name,channel,value_uv
    ts_idx = hl.index("timestamp") if "timestamp" in hl else None
    ch_idx = hl.index("channel") if "channel" in hl else None
    val_idx = hl.index("value_uv") if "value_uv" in hl else None

    if ts_idx is None or ch_idx is None or val_idx is None:
        raise ValueError(f"Long format requires timestamp, channel, value_uv columns. Got: {header}")

    # Read all rows, group by timestamp
    rows: dict[float, dict[str, float]] = {}
    channel_set: set[str] = set()

    with open(path, "r", encoding="utf-8") as f:
        reader = csv.reader(f)
        next(reader)
        for row in reader:
            if len(row) <= max(ts_idx, ch_idx, val_idx):
                continue
            try:
                ts = float(row[ts_idx])
                ch = row[ch_idx]
                val = float(row[val_idx])
                if ts not in rows:
                    rows[ts] = {}
                rows[ts][ch] = val
                channel_set.add(ch)
            except (ValueError, IndexError):
                continue

    channel_names = sorted(channel_set)
    timestamps = np.array(sorted(rows.keys()))

    # Normalize timestamps
    if timestamps.size > 0:
        if timestamps[0] > 1e9:
            timestamps = timestamps / 1000.0
        t0 = timestamps[0]
        timestamps = timestamps - t0

    # Build wide matrix: channels × samples
    data = np.zeros((len(channel_names), len(timestamps)))
    for si, ts in enumerate(sorted(rows.keys())):
        sample = rows[ts]
        for ci, ch in enumerate(channel_names):
            data[ci, si] = sample.get(ch, 0.0)

    print(f"  Long format: {data.shape[1]} samples, {data.shape[0]} channels: {channel_names}")
    print(f"  Duration: {timestamps[-1]:.2f}s" if timestamps.size > 0 else "  Duration: N/A")

    return {"path": path, "timestamps": timestamps, "data": data, "channels": channel_names, "header": header}


def compute_stats(rec: dict[str, Any], label: str) -> dict[str, Any]:
    """Compute statistics for a recording."""
    ts = rec["timestamps"]
    data = rec["data"]
    n_samples = data.shape[1]
    n_channels = data.shape[0]

    if n_samples < 2:
        return {"error": "Not enough samples"}

    duration = float(ts[-1] - ts[0])
    effective_sr = n_samples / max(duration, 0.001)

    # Gap analysis
    dts = np.diff(ts)
    gap_threshold = 2.0 / effective_sr  # 2x expected interval
    gaps = dts[dts > gap_threshold]
    gap_count = len(gaps)
    max_gap = float(np.max(dts)) if len(dts) > 0 else 0.0

    # Per-channel stats
    ch_stats = []
    for i in range(n_channels):
        ch_data = data[i, :]
        ch_stats.append({
            "name": rec["channels"][i],
            "mean": float(np.mean(ch_data)),
            "std": float(np.std(ch_data)),
            "min": float(np.min(ch_data)),
            "max": float(np.max(ch_data)),
            "ptp": float(np.ptp(ch_data)),
        })

    return {
        "label": label,
        "samples": n_samples,
        "channels": n_channels,
        "duration": duration,
        "effective_sr": effective_sr,
        "gap_count": gap_count,
        "max_gap_ms": max_gap * 1000,
        "mean_dt_ms": float(np.mean(dts)) * 1000 if len(dts) > 0 else 0,
        "std_dt_ms": float(np.std(dts)) * 1000 if len(dts) > 0 else 0,
        "channel_stats": ch_stats,
    }


def print_stats(stats: dict[str, Any]) -> None:
    print(f"\n=== {stats['label']} ===")
    print(f"  Samples:      {stats['samples']}")
    print(f"  Channels:     {stats['channels']}")
    print(f"  Duration:     {stats['duration']:.2f}s")
    print(f"  Effective SR: {stats['effective_sr']:.2f} Hz")
    print(f"  Gaps >2x:     {stats['gap_count']}")
    print(f"  Max gap:      {stats['max_gap_ms']:.2f} ms")
    print(f"  Mean dt:      {stats['mean_dt_ms']:.3f} ms")
    print(f"  Std dt:       {stats['std_dt_ms']:.3f} ms")
    print("  Per-channel:")
    for ch in stats["channel_stats"]:
        print(f"    {ch['name']}: mean={ch['mean']:8.2f}  std={ch['std']:8.2f}  min={ch['min']:10.2f}  max={ch['max']:10.2f}  ptp={ch['ptp']:10.2f}")


def compare_two(a: dict[str, Any], b: dict[str, Any]) -> None:
    """Print comparison between two recordings."""
    sa = compute_stats(a, "A")
    sb = compute_stats(b, "B")

    print_stats(sa)
    print_stats(sb)

    print("\n=== COMPARISON (A vs B) ===")
    print(f"  Sample count:   {sa['samples']} vs {sb['samples']}  (diff={abs(sa['samples']-sb['samples'])})")
    print(f"  Duration:       {sa['duration']:.2f}s vs {sb['duration']:.2f}s")
    print(f"  Effective SR:   {sa['effective_sr']:.2f} vs {sb['effective_sr']:.2f} Hz")
    print(f"  Gaps:           {sa['gap_count']} vs {sb['gap_count']}")
    print(f"  Max gap:        {sa['max_gap_ms']:.2f} vs {sb['max_gap_ms']:.2f} ms")

    # Channel-by-channel comparison (match by name if possible)
    matched = []
    for ca in sa["channel_stats"]:
        for cb in sb["channel_stats"]:
            if ca["name"] == cb["name"] or ca["name"].replace("raw_", "") == cb["name"].replace("raw_", ""):
                matched.append((ca, cb))
                break
    if not matched:
        # Fallback: match by index
        n = min(len(sa["channel_stats"]), len(sb["channel_stats"]))
        matched = [(sa["channel_stats"][i], sb["channel_stats"][i]) for i in range(n)]

    # Scale sanity check (µV vs V mismatch)
    mean_a = abs(matched[0][0]["mean"]) if matched else 0
    mean_b = abs(matched[0][1]["mean"]) if matched else 0
    if mean_a > 0 and mean_b > 0:
        ratio = max(mean_a, mean_b) / min(mean_a, mean_b)
        if ratio > 1000:
            print(f"\n  [WARN] Mean values differ by {ratio:.0f}x — possible unit mismatch (µV vs V).")
            print("         If ESP32 is in µV and SDK is in V, multiply SDK by 1e6 or divide ESP32 by 1e6.")

    print("\n  Per-channel comparison:")
    for ca, cb in matched:
        mean_diff = abs(ca["mean"] - cb["mean"])
        std_diff = abs(ca["std"] - cb["std"])
        ptp_ratio = min(ca["ptp"], cb["ptp"]) / max(ca["ptp"], cb["ptp"]) if max(ca["ptp"], cb["ptp"]) > 0 else 0
        print(f"    {ca['name']}: mean_diff={mean_diff:8.2f}  std_diff={std_diff:8.2f}  ptp_ratio={ptp_ratio:.3f}")

    # Cross-correlation (downsample to common length)
    if a["data"].shape[1] > 100 and b["data"].shape[1] > 100:
        n_common = min(a["data"].shape[1], b["data"].shape[1])
        print(f"\n  Cross-correlation (first {n_common} samples, channel 0):")
        da = a["data"][0, :n_common]
        db = b["data"][0, :n_common]
        # Normalize
        da_z = (da - np.mean(da)) / (np.std(da) + 1e-12)
        db_z = (db - np.mean(db)) / (np.std(db) + 1e-12)
        corr = np.corrcoef(da_z, db_z)[0, 1]
        print(f"    Pearson r = {corr:.4f}")


def plot_comparison(a: dict[str, Any], b: dict[str, Any]) -> None:
    """Plot comparison (requires matplotlib)."""
    try:
        import matplotlib.pyplot as plt
    except ImportError:
        print("matplotlib not installed, skipping plot. Run: pip install matplotlib")
        return

    n_ch = min(a["data"].shape[0], b["data"].shape[0])
    n_samples = min(a["data"].shape[1], b["data"].shape[1])

    fig, axes = plt.subplots(n_ch, 1, figsize=(14, 3 * n_ch), sharex=True)
    if n_ch == 1:
        axes = [axes]

    for i in range(n_ch):
        ax = axes[i]
        ta = a["timestamps"][:n_samples]
        tb = b["timestamps"][:n_samples]
        da = a["data"][i, :n_samples]
        db = b["data"][i, :n_samples]

        ax.plot(ta, da, alpha=0.7, label=f"A: {Path(a['path']).name}", linewidth=0.5)
        ax.plot(tb, db, alpha=0.7, label=f"B: {Path(b['path']).name}", linewidth=0.5)
        ax.set_ylabel(a["channels"][i] if i < len(a["channels"]) else f"ch{i}")
        ax.legend(loc="upper right")
        ax.grid(True, alpha=0.3)

    axes[-1].set_xlabel("Time (s)")
    plt.suptitle("EEG Comparison: A vs B")
    plt.tight_layout()
    plt.show()


def main():
    parser = argparse.ArgumentParser(description="Compare two EEG CSV recordings")
    parser.add_argument("a", help="First CSV file")
    parser.add_argument("b", help="Second CSV file")
    parser.add_argument("--plot", action="store_true", help="Show plot")
    parser.add_argument("--scale-a", type=float, default=1.0, help="Multiply all values in file A by this factor (e.g. 1e-6 for V->µV)")
    parser.add_argument("--scale-b", type=float, default=1.0, help="Multiply all values in file B by this factor")
    args = parser.parse_args()

    rec_a = load_csv(args.a)
    rec_b = load_csv(args.b)

    # Apply manual scaling
    if args.scale_a != 1.0:
        rec_a["data"] = rec_a["data"] * args.scale_a
    if args.scale_b != 1.0:
        rec_b["data"] = rec_b["data"] * args.scale_b

    compare_two(rec_a, rec_b)

    if args.plot:
        plot_comparison(rec_a, rec_b)


if __name__ == "__main__":
    main()
