"""Direct pipeline test: bypass LSL, feed data directly to DevicePipeline.

Compares streaming bandpower with offline reference.
"""
import csv
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).parent.parent / "src"))
from main import DevicePipeline
from config import DSPConfig, load_config
from filters import EEGFilter
from bandpower import BandPowerEngine


def load_sdk_raw(path: str):
    """Load SDK CSV raw columns."""
    with open(path, "r", encoding="utf-8") as f:
        reader = csv.reader(f)
        header = next(reader)
    header = [h.lstrip('\ufeff').strip() for h in header]
    raw_cols = [(i, h.replace("raw_", "")) for i, h in enumerate(header) if h.startswith("raw_")]
    data = {name: [] for _, name in raw_cols}
    with open(path, "r", encoding="utf-8") as f:
        reader = csv.reader(f)
        next(reader)
        for row in reader:
            for col_idx, name in raw_cols:
                data[name].append(float(row[col_idx]) if col_idx < len(row) else 0.0)

    arr = np.column_stack([data[name] for name in ['O1', 'T3', 'T4', 'O2']])
    return arr


def main():
    csv_path = "../../var/validation/sdk_dev5_60s.csv"
    arr = load_sdk_raw(csv_path)
    print(f"[LOAD] {arr.shape[0]} samples loaded")

    # Load config
    config = load_config("config.json")
    config.devices = [d for d in config.devices if d.mac == "c1:b9:9b:4e:88:70"]

    # --- Streaming pipeline ---
    pipeline = DevicePipeline(label="5", serial="822222", mac="c1:b9:9b:4e:88:70", config=config)
    pipeline.reset()

    chunk_size = 10
    for i in range(0, len(arr), chunk_size):
        chunk = arr[i:i+chunk_size]
        pipeline.process_chunk(float(i) / 250.0, chunk)

    streaming_bp = pipeline.last_bandpower.copy()
    print(f"\n=== Streaming Pipeline (chunk_size={chunk_size}) ===")
    print(f"  Samples processed: {pipeline.samples_processed}")
    for band, val in streaming_bp.items():
        print(f"  {band}: {val:.6f}")

    # --- Offline reference (same filters + bandpower) ---
    flt = EEGFilter(
        fs=config.filters.sample_rate,
        notch_freq=config.filters.notch_freq,
        bandpass_low=config.filters.bandpass_low,
        bandpass_high=config.filters.bandpass_high,
    )
    filtered = flt.process(arr)

    bp = BandPowerEngine(
        fs=config.filters.sample_rate,
        window_sec=config.bandpower.window_sec,
        overlap=config.bandpower.overlap,
        bands=config.bandpower.bands,
        ema_alpha=config.bandpower.ema_alpha,
    )

    window_samples = int(config.bandpower.window_sec * config.filters.sample_rate)
    step = int(window_samples * config.bandpower.overlap)

    offline_results = []
    for i in range(window_samples, filtered.shape[0], step):
        window = filtered[i - window_samples:i]
        bp_ch = bp.compute_all_channels(window)
        avg = {band: sum(bp_ch[ch][band] for ch in bp_ch) / len(bp_ch) 
               for band in config.bandpower.bands.keys()}
        offline_results.append(avg)

    last_offline = offline_results[-1]
    print(f"\n=== Offline Reference (batch, {len(offline_results)} windows) ===")
    for band, val in last_offline.items():
        print(f"  {band}: {val:.6f}")

    # --- Comparison ---
    print(f"\n=== DIFFERENCE (Streaming - Offline) ===")
    for band in config.bandpower.bands.keys():
        diff = streaming_bp.get(band, 0) - last_offline.get(band, 0)
        pct = (diff / last_offline[band] * 100) if last_offline[band] != 0 else 0
        print(f"  {band}: diff={diff:+.6f} ({pct:+.1f}%)")

    # Also test with chunk_size=100
    pipeline2 = DevicePipeline(label="5", serial="822222", mac="c1:b9:9b:4e:88:70", config=config)
    pipeline2.reset()
    for i in range(0, len(arr), 100):
        chunk = arr[i:i+100]
        pipeline2.process_chunk(float(i) / 250.0, chunk)

    print(f"\n=== Streaming (chunk_size=100) ===")
    for band, val in pipeline2.last_bandpower.items():
        print(f"  {band}: {val:.6f}")


if __name__ == "__main__":
    main()
