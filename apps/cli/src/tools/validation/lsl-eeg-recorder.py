"""
LSL EEG Recorder — records any LSL EEG stream to CSV.

Usage:
    # Record CLI stream
    python lsl-eeg-recorder.py --name "Neiry-Headband*" --duration 30 --out cli_eeg_30s.csv

    # Record ESP32 bridge stream
    python lsl-eeg-recorder.py --name "Neiry-ESP32*" --duration 30 --out esp_eeg_30s.csv

    # Auto-discover (first EEG stream found)
    python lsl-eeg-recorder.py --duration 120 --out eeg_120s.csv
"""
import argparse
import csv
import sys
import time
from pathlib import Path

try:
    import pylsl
except ImportError:
    print("ERROR: pylsl not installed. Run: pip install pylsl")
    sys.exit(1)


def resolve_stream(name_pattern: str | None = None, timeout: float = 10.0) -> pylsl.StreamInfo:
    """Resolve an EEG LSL stream.
    
    On Windows, name-based resolution is often unreliable across process boundaries
    due to multicast/firewall quirks. We fall back to type-based resolution and
    then filter by name locally.
    """
    print("[LSL] Resolving streams...")
    t0 = time.time()
    last_err = None
    while time.time() - t0 < timeout:
        streams: list[pylsl.StreamInfo] = []
        try:
            if name_pattern:
                # Try name-based first (fast when it works)
                streams = pylsl.resolve_byprop("name", name_pattern, timeout=1)
            if not streams:
                # Fallback: resolve all EEG streams by type
                streams = pylsl.resolve_byprop("type", "EEG", timeout=1)
        except Exception as e:
            last_err = e
            time.sleep(0.5)
            continue

        # Filter for EEG type and optional name match
        for s in streams:
            if s.type() != "EEG":
                continue
            if name_pattern and name_pattern not in s.name():
                continue
            print(f"[LSL] Found: {s.name()} ({s.channel_count()}ch @ {s.nominal_srate()}Hz)")
            return s

        if name_pattern:
            print(f"  waiting for '{name_pattern}'...")
        else:
            print("  waiting for any EEG stream...")
    raise RuntimeError(f"No EEG stream found (last error: {last_err})")


def record_stream(out_path: str, duration_sec: int, name_pattern: str | None) -> None:
    stream_info = resolve_stream(name_pattern)
    inlet = pylsl.StreamInlet(stream_info)
    inlet.open_stream()

    ch_count = stream_info.channel_count()
    srate = stream_info.nominal_srate()
    print(f"[LSL] Opened {stream_info.name()}: {ch_count}ch @ {srate}Hz")

    # Try to get channel labels
    labels = []
    try:
        desc = stream_info.desc()
        chns = desc.child("channels")
        if chns:
            ch = chns.child("channel")
            while ch:
                label = ch.child_value("label") or f"ch{len(labels)}"
                labels.append(label)
                ch = ch.next_sibling()
    except Exception:
        pass
    if len(labels) != ch_count:
        labels = [f"ch{i}" for i in range(ch_count)]

    header = ["timestamp_lsl"] + labels

    stats = {"samples": 0, "gaps": 0, "last_ts": 0.0, "min_dt": float("inf"), "max_dt": 0.0}

    with open(out_path, "w", newline="", encoding="utf-8") as f:
        writer = csv.writer(f)
        writer.writerow(header)

        t0 = time.time()
        last_report = t0
        while time.time() - t0 < duration_sec:
            sample, timestamp = inlet.pull_sample(timeout=1.0)
            if sample is None:
                continue

            writer.writerow([f"{timestamp:.6f}"] + [f"{v:.6f}" for v in sample])
            stats["samples"] += 1

            if stats["last_ts"] > 0:
                dt = timestamp - stats["last_ts"]
                if dt > 0:
                    stats["min_dt"] = min(stats["min_dt"], dt)
                    stats["max_dt"] = max(stats["max_dt"], dt)
                    if dt > 0.01:  # > 10ms gap at 250Hz is suspicious
                        stats["gaps"] += 1
            stats["last_ts"] = timestamp

            if time.time() - last_report > 1.0:
                elapsed = time.time() - t0
                expected = int(elapsed * srate)
                loss = max(0, expected - stats["samples"]) / max(1, expected) * 100
                print(f"  {elapsed:.1f}s  samples={stats['samples']}  expected≈{expected}  loss={loss:.2f}%  gaps={stats['gaps']}")
                last_report = time.time()

    elapsed = time.time() - t0
    expected = int(elapsed * srate)
    actual = stats["samples"]
    print(f"[LSL] Done. Duration={elapsed:.1f}s, Samples={actual}, Expected≈{expected}, Loss={max(0,expected-actual)/max(1,expected)*100:.2f}%")
    print(f"[LSL] Min dt={stats['min_dt']*1000:.3f}ms, Max dt={stats['max_dt']*1000:.3f}ms")
    print(f"[LSL] Saved to {out_path}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Record LSL EEG stream to CSV")
    parser.add_argument("--duration", type=int, default=30, help="Recording duration in seconds (default: 30)")
    parser.add_argument("--out", type=str, default="lsl_eeg.csv", help="Output CSV path (default: lsl_eeg.csv)")
    parser.add_argument("--name", type=str, default=None, help="LSL stream name pattern (default: auto)")
    args = parser.parse_args()

    record_stream(args.out, args.duration, args.name)
