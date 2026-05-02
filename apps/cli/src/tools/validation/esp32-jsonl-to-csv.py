"""Convert ESP32 bridge runtime.jsonl to wide-format EEG CSV for comparison."""
import argparse
import csv
import json
from pathlib import Path

# Empirical scaling to match SDK Capsule output (~2.53e-6 per raw count).
# Theoretical formula (2.4/16)*1e6/8388607 = 0.01788 produces amplitudes
# ~7000x larger than SDK get_raw_value().
UV_SCALE = 2.53e-6
CHANNELS = ['O1', 'T3', 'T4', 'O2']


def convert(jsonl_path: str, csv_path: str) -> None:
    print(f'[LOAD] {jsonl_path}')
    packets = 0
    frames_total = 0
    with open(jsonl_path, 'r', encoding='utf-8') as f:
        with open(csv_path, 'w', newline='', encoding='utf-8') as out:
            writer = csv.writer(out)
            writer.writerow(['timestamp'] + [f'raw_{c}' for c in CHANNELS])
            for line in f:
                line = line.strip()
                if not line:
                    continue
                try:
                    event = json.loads(line)
                except json.JSONDecodeError:
                    continue
                if event.get('type') != 'stream.packet':
                    continue
                payload = event.get('payload', {})
                frames = payload.get('frames', [])
                if not frames:
                    continue
                ts_us = int(event.get('ts', 0))
                # ts is packet arrival time; distribute frames backwards
                frame_interval_us = 4000  # 250 Hz
                for idx, frame in enumerate(frames):
                    if len(frame) < 4:
                        continue
                    # frame timestamp = packet_ts - (remaining frames after this) * interval
                    frame_ts = (ts_us - (len(frames) - 1 - idx) * frame_interval_us) / 1_000_000.0
                    scaled = [float(v) * UV_SCALE for v in frame[:4]]
                    writer.writerow([f'{frame_ts:.3f}'] + [f'{v:.6f}' for v in scaled])
                    frames_total += 1
                packets += 1
    print(f'  Done: {packets} packets, {frames_total} frames -> {csv_path}')


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('jsonl', help='Path to runtime.jsonl')
    parser.add_argument('-o', '--out', required=True, help='Output CSV path')
    args = parser.parse_args()
    convert(args.jsonl, args.out)
