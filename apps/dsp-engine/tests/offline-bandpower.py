"""Offline bandpower calculator from SDK raw EEG CSV.

Compares bandpower computed from SDK raw data (using our BandPowerEngine)
with DSP Engine bandpower.jsonl output.

Usage:
    python offline-bandpower.py sdk_eeg.csv --duration 60
    python offline-bandpower.py sdk_eeg.csv --compare bandpower.jsonl
"""
import argparse
import csv
import json
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).parent.parent / "src"))
from bandpower import BandPowerEngine


def load_sdk_raw(path: str, duration_sec: int = None):
    """Load SDK CSV and return raw EEG data per channel."""
    print(f"[LOAD] {path}")
    with open(path, "r", encoding="utf-8") as f:
        reader = csv.reader(f)
        header = next(reader)
    
    header = [h.lstrip('\ufeff').strip() for h in header]
    
    # Find raw columns
    raw_cols = []
    for i, h in enumerate(header):
        if h.startswith("raw_"):
            raw_cols.append((i, h.replace("raw_", "")))
    
    if not raw_cols:
        raise ValueError(f"No raw_* columns found in {path}. Header: {header}")
    
    print(f"  Found {len(raw_cols)} raw channels: {[n for _, n in raw_cols]}")
    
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
    
    # Limit to duration if specified
    if duration_sec and timestamps:
        t0 = timestamps[0]
        cutoff = t0 + duration_sec * 1000  # timestamps are in ms
        idx = next((i for i, ts in enumerate(timestamps) if ts > cutoff), len(timestamps))
        timestamps = timestamps[:idx]
        for name in data:
            data[name] = data[name][:idx]
    
    print(f"  Loaded {len(timestamps)} samples, duration ~{(timestamps[-1]-timestamps[0])/1000:.1f}s")
    return {name: np.array(values) for name, values in data.items()}


def compute_bandpower(ch_data: dict[str, np.ndarray], fs: float = 250.0):
    """Compute bandpower for all channels using our BandPowerEngine."""
    engine = BandPowerEngine(fs=fs, window_sec=4.0)
    
    # Process channel by channel
    results = {}
    for ch_name, samples in ch_data.items():
        bp = engine.compute(samples)
        results[ch_name] = {k: float(v) for k, v in bp.items()}
    
    # Average across channels
    avg = {}
    for band in ['theta', 'alpha', 'beta', 'gamma']:
        values = [results[ch][band] for ch in results]
        avg[band] = sum(values) / len(values)
    
    return results, avg


def load_dsp_bandpower(path: str):
    """Load last bandpower entry from DSP Engine bandpower.jsonl."""
    print(f"[LOAD] {path}")
    entries = []
    with open(path, "r", encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if line:
                entries.append(json.loads(line))
    
    if not entries:
        return None
    
    # Return last entry
    last = entries[-1]
    print(f"  Loaded {len(entries)} entries, last at ts={last.get('ts', 'N/A')}")
    return {k: v for k, v in last.items() if k in ['theta', 'alpha', 'beta', 'gamma']}


def main():
    parser = argparse.ArgumentParser(description="Offline bandpower from SDK raw CSV")
    parser.add_argument("sdk_csv", help="SDK raw EEG CSV file")
    parser.add_argument("--duration", type=int, default=None, help="Limit to first N seconds")
    parser.add_argument("--compare", type=str, default=None, help="DSP bandpower.jsonl to compare with")
    parser.add_argument("--fs", type=float, default=250.0, help="Sample rate (default: 250)")
    args = parser.parse_args()
    
    # Load SDK data
    ch_data = load_sdk_raw(args.sdk_csv, args.duration)
    
    # Compute bandpower
    print("\n[COMPUTE] Bandpower from SDK raw data...")
    per_ch, avg = compute_bandpower(ch_data, args.fs)
    
    print("\n=== SDK Offline Bandpower ===")
    print(f"  Average across channels:")
    for band, value in avg.items():
        print(f"    {band}: {value:.6f}")
    
    print("\n  Per-channel:")
    for ch_name, bp in per_ch.items():
        print(f"    {ch_name}: theta={bp['theta']:.4f} alpha={bp['alpha']:.4f} beta={bp['beta']:.4f} gamma={bp['gamma']:.4f}")
    
    # Compare with DSP if provided
    if args.compare:
        dsp_bp = load_dsp_bandpower(args.compare)
        if dsp_bp:
            print("\n=== DSP Engine Bandpower (last entry) ===")
            for band, value in dsp_bp.items():
                print(f"    {band}: {value:.6f}")
            
            print("\n=== DIFFERENCE (SDK - DSP) ===")
            for band in ['theta', 'alpha', 'beta', 'gamma']:
                diff = avg[band] - dsp_bp.get(band, 0)
                pct = (diff / dsp_bp[band] * 100) if dsp_bp.get(band, 0) != 0 else 0
                print(f"    {band}: diff={diff:+.6f} ({pct:+.1f}%)")
        else:
            print("\n[ERROR] Could not load DSP bandpower.")


if __name__ == "__main__":
    main()
