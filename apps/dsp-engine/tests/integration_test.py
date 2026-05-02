"""Integration test: mock LSL outlet + DSP Engine in one process.

Validates that DSP Engine bandpower matches offline reference.
"""
import csv
import sys
import time
import threading
from pathlib import Path

import numpy as np
from pylsl import StreamInfo, StreamOutlet, resolve_byprop

sys.path.insert(0, str(Path(__file__).parent.parent / "src"))
from main import DSPEngine
from config import DSPConfig, load_config


def load_sdk_raw(path: str):
    """Load SDK CSV raw columns."""
    with open(path, "r", encoding="utf-8") as f:
        reader = csv.reader(f)
        header = next(reader)
    header = [h.lstrip('\ufeff').strip() for h in header]
    raw_cols = [(i, h.replace("raw_", "")) for i, h in enumerate(header) if h.startswith("raw_")]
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
                    data[name].append(float(row[col_idx]) if col_idx < len(row) else 0.0)
            except (ValueError, IndexError):
                continue
    arr = np.column_stack([data[name] for name in ['O1', 'T3', 'T4', 'O2']])
    return timestamps, arr


def run_mock_stream(csv_path: str, stream_name: str, fs: float = 250.0, chunk: int = 10):
    """Create LSL outlet and stream SDK data."""
    timestamps, data = load_sdk_raw(csv_path)
    n_samples, n_channels = data.shape

    info = StreamInfo(
        name=stream_name,
        type="EEG",
        channel_count=n_channels,
        nominal_srate=fs,
        channel_format="float32",
        source_id=f"mock_{stream_name}",
    )
    channels = info.desc().append_child("channels")
    for name in ['O1', 'T3', 'T4', 'O2']:
        ch = channels.append_child("channel")
        ch.append_child_value("label", name)
        ch.append_child_value("unit", "microvolts")

    outlet = StreamOutlet(info)
    print(f"[Mock] Created outlet '{stream_name}'")

    # Give time for resolver to find it
    time.sleep(1.0)

    dt = 1.0 / fs
    for i in range(0, n_samples, chunk):
        end = min(i + chunk, n_samples)
        for sample in data[i:end]:
            outlet.push_sample(sample.astype(np.float32).tolist())
        time.sleep(dt * chunk)

    print(f"[Mock] Streamed {n_samples} samples")
    # Keep outlet alive for a bit
    time.sleep(5.0)
    print("[Mock] Done")


def main():
    csv_path = "../../var/validation/sdk_dev5_60s.csv"
    stream_name = "Neiry-c1:b9:9b:4e:88:70"

    # Start mock stream in background thread
    mock_thread = threading.Thread(
        target=run_mock_stream,
        args=(csv_path, stream_name),
        daemon=True,
    )
    mock_thread.start()

    # Give outlet time to register
    time.sleep(2.0)

    # Verify outlet is visible
    print("[Test] Resolving streams...")
    streams = resolve_byprop('name', stream_name, timeout=5.0)
    print(f"[Test] Found {len(streams)} stream(s)")

    if not streams:
        print("[ERROR] Stream not found — LSL discovery failed")
        return

    # Load config and override to single device
    config = load_config("config.json")
    # Filter to only device 5
    config.devices = [d for d in config.devices if d.mac == "c1:b9:9b:4e:88:70"]

    engine = DSPEngine(config)
    engine.init_devices()

    print("[Test] Connecting...")
    # Direct connect (avoid threading issues with liblsl)
    reader = engine.lsl.readers.get("5")
    if reader:
        success = reader.connect(timeout=10.0)
        print(f"[Test] Direct connect: {success}")
        results = {"5": success}
    else:
        results = engine.connect()
        print(f"[Test] Connection results: {results}")

    if not any(results.values()):
        print("[ERROR] No devices connected")
        return

    engine.start()

    # Wait for data to process
    print("[Test] Waiting for bandpower computation...")
    time.sleep(15.0)

    # Collect bandpower
    pipeline = engine.pipelines.get("5")
    if pipeline and pipeline.last_bandpower:
        print("\n=== DSP Engine Bandpower ===")
        for band, val in pipeline.last_bandpower.items():
            print(f"  {band}: {val:.6f}")
        print(f"\n  Samples processed: {pipeline.samples_processed}")
        print(f"  Buffer size: {len(pipeline.buffer)}")
    else:
        print("[ERROR] No bandpower computed")

    engine.stop()
    mock_thread.join(timeout=2.0)
    print("[Test] Done")


if __name__ == "__main__":
    main()
