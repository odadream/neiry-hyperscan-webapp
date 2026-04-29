#!/usr/bin/env python3
"""
Offline comparison of two EEG CSV recordings.
Computes correlation, power spectral density, and descriptive stats.

Usage:
    python compare-csv.py --a capture/esp32_20240429_120000.csv --b capture/cli_20240429_120000.csv
"""

import sys
import argparse
import csv
import numpy as np
from pathlib import Path

try:
    from scipy import signal
    HAS_SCIPY = True
except ImportError:
    HAS_SCIPY = False
    print("[WARN] scipy not installed — PSD comparison disabled. Run: pip install scipy")


def load_csv(path: Path):
    times = []
    data = []
    with open(path, "r", newline="") as f:
        reader = csv.reader(f)
        header = next(reader)
        ch_cols = [i for i, h in enumerate(header) if h.startswith("ch")]
        for row in reader:
            if not row:
                continue
            times.append(float(row[0]))
            data.append([float(row[c]) for c in ch_cols])
    return np.array(times), np.array(data), [header[c] for c in ch_cols]


def compute_psd(x: np.ndarray, fs: float):
    if not HAS_SCIPY:
        return None, None
    freqs, psd = signal.welch(x, fs, nperseg=min(1024, len(x)))
    return freqs, psd


def compare_files(path_a: Path, path_b: Path):
    print(f"[LOAD] A: {path_a}")
    t_a, d_a, ch_names = load_csv(path_a)
    print(f"       Samples: {len(t_a)} | Duration: {t_a[-1]-t_a[0]:.1f}s | Channels: {len(ch_names)}")

    print(f"[LOAD] B: {path_b}")
    t_b, d_b, _ = load_csv(path_b)
    print(f"       Samples: {len(t_b)} | Duration: {t_b[-1]-t_b[0]:.1f}s | Channels: {len(ch_names)}")

    # Resample to common length for correlation
    min_len = min(len(d_a), len(d_b))
    d_a = d_a[:min_len]
    d_b = d_b[:min_len]

    print("\n" + "=" * 60)
    print("DESCRIPTIVE STATISTICS")
    print("=" * 60)
    for i, ch in enumerate(ch_names):
        mean_a = np.mean(d_a[:, i])
        std_a = np.std(d_a[:, i])
        mean_b = np.mean(d_b[:, i])
        std_b = np.std(d_b[:, i])
        print(f"{ch}:")
        print(f"  A: mean={mean_a:8.2f}  std={std_a:8.2f}  range=[{np.min(d_a[:, i]):8.1f}, {np.max(d_a[:, i]):8.1f}]")
        print(f"  B: mean={mean_b:8.2f}  std={std_b:8.2f}  range=[{np.min(d_b[:, i]):8.1f}, {np.max(d_b[:, i]):8.1f}]")
        diff_pct = abs(std_a - std_b) / ((std_a + std_b) / 2) * 100 if (std_a + std_b) > 0 else 0
        print(f"  Std diff: {diff_pct:.1f}%")

    print("\n" + "=" * 60)
    print("CROSS-CORRELATION (per channel)")
    print("=" * 60)
    for i, ch in enumerate(ch_names):
        # Normalize
        a = (d_a[:, i] - np.mean(d_a[:, i])) / (np.std(d_a[:, i]) + 1e-12)
        b = (d_b[:, i] - np.mean(d_b[:, i])) / (np.std(d_b[:, i]) + 1e-12)
        corr = np.corrcoef(a, b)[0, 1]
        print(f"  {ch}: r = {corr:.4f}  {'PASS' if corr > 0.85 else 'WARN' if corr > 0.5 else 'FAIL'}")

    if HAS_SCIPY:
        print("\n" + "=" * 60)
        print("POWER SPECTRAL DENSITY (1-45 Hz)")
        print("=" * 60)
        fs = 250.0
        for i, ch in enumerate(ch_names):
            freqs_a, psd_a = compute_psd(d_a[:, i], fs)
            freqs_b, psd_b = compute_psd(d_b[:, i], fs)
            if freqs_a is None:
                continue
            # Compare total power in bands
            bands = {
                "delta": (1, 4),
                "theta": (4, 8),
                "alpha": (8, 13),
                "beta": (13, 30),
                "gamma": (30, 45),
            }
            print(f"{ch}:")
            for band, (f_low, f_high) in bands.items():
                mask = (freqs_a >= f_low) & (freqs_a <= f_high)
                pow_a = np.sum(psd_a[mask])
                pow_b = np.sum(psd_b[mask])
                diff = abs(pow_a - pow_b) / ((pow_a + pow_b) / 2 + 1e-12) * 100
                status = "PASS" if diff < 30 else "WARN" if diff < 60 else "FAIL"
                print(f"  {band:6s}: A={pow_a:10.2e}  B={pow_b:10.2e}  diff={diff:5.1f}%  [{status}]")

    print("\n" + "=" * 60)
    print("OVERALL")
    print("=" * 60)
    corrs = []
    for i, ch in enumerate(ch_names):
        a = (d_a[:, i] - np.mean(d_a[:, i])) / (np.std(d_a[:, i]) + 1e-12)
        b = (d_b[:, i] - np.mean(d_b[:, i])) / (np.std(d_b[:, i]) + 1e-12)
        corrs.append(np.corrcoef(a, b)[0, 1])
    avg_corr = np.mean(corrs)
    print(f"Average correlation: {avg_corr:.4f}")
    if avg_corr > 0.85:
        print("RESULT: PASS — streams are highly correlated")
    elif avg_corr > 0.5:
        print("RESULT: WARN — moderate correlation, investigate")
    else:
        print("RESULT: FAIL — low correlation, check source configuration")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--a", type=str, required=True, help="First CSV file")
    parser.add_argument("--b", type=str, required=True, help="Second CSV file")
    args = parser.parse_args()
    compare_files(Path(args.a), Path(args.b))


if __name__ == "__main__":
    main()
