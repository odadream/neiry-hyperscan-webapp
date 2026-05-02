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


def load_csv_eeg(path: str, duration_sec: int = None, scale: float = 1.0):
    """Load EEG CSV and return data per channel.
    
    Supports two formats:
    - SDK: columns raw_O1, raw_T3, raw_T4, raw_O2 (timestamp in ms)
    - ESP32: columns ch0, ch1, ch2, ch3 (timestamp in LSL seconds)
    """
    print(f"[LOAD] {path}")
    with open(path, "r", encoding="utf-8") as f:
        reader = csv.reader(f)
        header = next(reader)
    
    header = [h.lstrip('\ufeff').strip() for h in header]
    
    # Detect format
    raw_cols = []
    for i, h in enumerate(header):
        if h.startswith("raw_"):
            raw_cols.append((i, h.replace("raw_", "")))
    
    esp32_cols = []
    ch_map = ['O1', 'T3', 'T4', 'O2']
    for i, h in enumerate(header):
        if h.startswith("ch") and h[2:].isdigit():
            idx = int(h[2:])
            if idx < len(ch_map):
                esp32_cols.append((i, ch_map[idx]))
    
    if raw_cols:
        print(f"  Detected SDK format: {len(raw_cols)} channels: {[n for _, n in raw_cols]}")
        cols = raw_cols
        ts_in_ms = True
    elif esp32_cols:
        print(f"  Detected ESP32 format: {len(esp32_cols)} channels: {[n for _, n in esp32_cols]}")
        cols = esp32_cols
        ts_in_ms = False
    else:
        raise ValueError(f"No recognized EEG columns found in {path}. Header: {header}")
    
    data = {name: [] for _, name in cols}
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
                for col_idx, name in cols:
                    val = float(row[col_idx]) if col_idx < len(row) else 0.0
                    data[name].append(val * scale)
            except (ValueError, IndexError):
                continue
    
    # Limit to duration if specified
    if duration_sec and timestamps:
        t0 = timestamps[0]
        if ts_in_ms:
            cutoff = t0 + duration_sec * 1000
        else:
            cutoff = t0 + duration_sec
        idx = next((i for i, ts in enumerate(timestamps) if ts > cutoff), len(timestamps))
        timestamps = timestamps[:idx]
        for name in data:
            data[name] = data[name][:idx]
    
    duration = (timestamps[-1]-timestamps[0])/(1000 if ts_in_ms else 1) if len(timestamps) > 1 else 0
    print(f"  Loaded {len(timestamps)} samples, duration ~{duration:.1f}s")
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
    parser.add_argument("eeg_csv", help="EEG CSV file (SDK or ESP32 format)")
    parser.add_argument("--duration", type=int, default=None, help="Limit to first N seconds")
    parser.add_argument("--compare", type=str, default=None, help="DSP bandpower.jsonl to compare with")
    parser.add_argument("--fs", type=float, default=250.0, help="Sample rate (default: 250)")
    args = parser.parse_args()
    
    # Load EEG data (SDK or ESP32 format)
    ch_data = load_csv_eeg(args.eeg_csv, args.duration)
    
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
