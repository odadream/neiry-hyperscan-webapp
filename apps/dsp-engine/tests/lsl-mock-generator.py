"""Mock LSL EEG generator for DSP Engine.

Publishes synthetic 4-channel EEG outlets matching the bridge naming
contract used by the DSP Engine. Stream name template (default):

    Neiry-mock-<mac4>

where ``mac4`` is the last 4 hex chars of the device MAC (e.g. ``e51c``).
The DSP Engine matches inlets by the same ``mac4`` suffix
(see ``apps/dsp-engine/src/lsl_reader.py``), so mock and real bridge
streams are interchangeable from DSP's point of view.

Configuration is read from ``apps/dsp-engine/config.json`` (path can be
overridden with ``--config``). The generator can stream the first
``--n-devices N`` entries (1..12).

Usage::

    # 12 mock devices, default config
    python apps/dsp-engine/tests/lsl-mock-generator.py --n-devices 12

    # Single device for quick smoke test
    python apps/dsp-engine/tests/lsl-mock-generator.py --n-devices 1

    # Explicit config and custom template
    python apps/dsp-engine/tests/lsl-mock-generator.py \\
        --config apps/dsp-engine/config.json \\
        --n-devices 4 \\
        --name-template "Neiry-mock-{mac4}"
"""
from __future__ import annotations

import argparse
import json
import math
import random
import sys
import time
from pathlib import Path
from typing import Dict, List

import numpy as np
from pylsl import StreamInfo, StreamOutlet

FS = 250
CHANNELS = ['O1', 'T3', 'T4', 'O2']
THETA_HZ = 6.0
ALPHA_HZ = 10.0
BETA_HZ = 20.0
GAMMA_HZ = 40.0

# Repo root: this file is apps/dsp-engine/tests/lsl-mock-generator.py
# parents[0]=tests, [1]=dsp-engine, [2]=apps, [3]=repo root.
REPO_ROOT = Path(__file__).resolve().parents[3]
DEFAULT_CONFIG = REPO_ROOT / "apps" / "dsp-engine" / "config.json"


def load_devices(config_path: Path, n: int) -> List[Dict[str, str]]:
    """Load first ``n`` devices from DSP config.json.

    Returns dicts with the keys the generator needs: label, serial, mac.
    """
    if not config_path.exists():
        raise FileNotFoundError(f"DSP config not found: {config_path}")
    with open(config_path, 'r', encoding='utf-8') as f:
        data = json.load(f)
    devices = data.get('devices', [])
    if not devices:
        raise ValueError(f"No devices in {config_path}")
    if n < 1:
        raise ValueError("--n-devices must be >= 1")
    return devices[:n]


def mac4(mac: str) -> str:
    """Last 4 hex chars of MAC, lower-case (matches bridge naming)."""
    return mac.replace(':', '').lower()[-4:]


def generate_eeg(alpha_power: float = 1.0, noise_level: float = 10.0,
                 blink_prob: float = 0.001, jaw_prob: float = 0.0005, n_samples: int = FS) -> np.ndarray:
    """Generate 1 second of synthetic 4-channel EEG (O1, T3, T4, O2)."""
    t = np.arange(n_samples) / FS

    signal = np.random.randn(n_samples, 4) * noise_level

    alpha = alpha_power * np.sin(2 * np.pi * 10.0 * t)
    signal[:, 0] += alpha  # O1
    signal[:, 3] += alpha  # O2

    theta = 0.5 * alpha_power * np.sin(2 * np.pi * 6.0 * t)
    signal[:, 1] += theta
    signal[:, 2] += theta

    if random.random() < blink_prob:
        blink_start = random.randint(20, n_samples - 40)
        blink_duration = random.randint(15, 40)
        blink_amp = random.uniform(80, 150)
        for i in (0, 3):
            signal[blink_start:blink_start + blink_duration, i] += blink_amp

    if random.random() < jaw_prob:
        jaw_start = random.randint(50, n_samples - 50)
        jaw_duration = random.randint(50, 100)
        jaw_amp = random.uniform(30, 60)
        hf = jaw_amp * np.sin(2 * np.pi * 60.0 * t[jaw_start:jaw_start + jaw_duration])
        signal[jaw_start:jaw_start + jaw_duration, :] += hf[:, None]

    return signal.astype(np.float32)


def generate_eeg_multiband(
    dominant_band: str,
    dominant_amp: float,
    baseline_amp: float,
    noise_level: float = 8.0,
    blink_prob: float = 0.001,
    jaw_prob: float = 0.0005,
    n_samples: int = FS,
) -> np.ndarray:
    """Generate synthetic EEG with a controllable dominant rhythm band.

    `rhythm_match` in DSP is computed from normalized bandpower shares, so this
    generator intentionally injects narrowband sinusoids in theta/alpha/beta/gamma.
    """
    t = np.arange(n_samples) / FS
    signal = np.random.randn(n_samples, 4) * noise_level

    # Choose amplitude per band so the dominant band easily passes dom_min_share
    # (see apps/dsp-engine/config.json sync.dom_min_share).
    amps = {
        'theta': baseline_amp,
        'alpha': baseline_amp,
        'beta': baseline_amp,
        'gamma': baseline_amp,
    }
    if dominant_band not in amps:
        dominant_band = 'alpha'
    amps[dominant_band] = dominant_amp

    for band, hz in [
        ('theta', THETA_HZ),
        ('alpha', ALPHA_HZ),
        ('beta', BETA_HZ),
        ('gamma', GAMMA_HZ),
    ]:
        amp = amps[band]
        s = amp * np.sin(2 * np.pi * hz * t)
        # Add to all channels so device-level bandpower (averaging channels) stays dominant.
        signal[:, :] += s[:, None]

    if random.random() < blink_prob:
        blink_start = random.randint(20, n_samples - 40)
        blink_duration = random.randint(15, 40)
        blink_amp = random.uniform(50, 120)
        # Blink-like transient: affects occipital channels primarily.
        for i in (0, 3):
            signal[blink_start : blink_start + blink_duration, i] += blink_amp

    if random.random() < jaw_prob:
        jaw_start = random.randint(50, n_samples - 50)
        jaw_duration = random.randint(50, 100)
        jaw_amp = random.uniform(20, 45)
        hf = jaw_amp * np.sin(2 * np.pi * 60.0 * t[jaw_start : jaw_start + jaw_duration])
        signal[jaw_start : jaw_start + jaw_duration, :] += hf[:, None]

    return signal.astype(np.float32)


def parse_args() -> argparse.Namespace:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument('--config', type=Path, default=DEFAULT_CONFIG,
                   help='Path to DSP config.json (default: apps/dsp-engine/config.json).')
    p.add_argument('--n-devices', type=int, default=12,
                   help='Number of devices to mock (1..len(devices)). Default 12.')
    p.add_argument('--name-template', type=str, default='Neiry-mock-{mac4}',
                   help="Stream name template. Available fields: {label}, {serial}, {mac}, {mac4}.")
    p.add_argument('--duration', type=float, default=0.0,
                   help='Stop after N seconds (0 = run forever).')
    p.add_argument(
        '--dominant-pattern',
        type=str,
        default='legacy',
        help="How to choose per-device dominant rhythm for rhythm_match sync. "
             "Options: legacy (old behavior), cycle4 (theta/alpha/beta/gamma repeat).",
    )
    p.add_argument(
        '--dominant-amp',
        type=float,
        default=2.2,
        help='Amplitude of the dominant rhythm sinusoid (for dominant-pattern != legacy).',
    )
    p.add_argument(
        '--baseline-amp',
        type=float,
        default=0.15,
        help='Amplitude of non-dominant rhythms sinusoid (dominant-pattern != legacy).',
    )
    p.add_argument(
        '--noise-level',
        type=float,
        default=8.0,
        help='Gaussian noise level added to synthetic EEG.',
    )
    p.add_argument(
        '--blink-prob',
        type=float,
        default=0.001,
        help='Probability of blink-like transient injection per generated chunk.',
    )
    p.add_argument(
        '--jaw-prob',
        type=float,
        default=0.0005,
        help='Probability of 60Hz jaw-like transient injection per generated chunk.',
    )
    return p.parse_args()


def main() -> int:
    args = parse_args()
    devices = load_devices(args.config, args.n_devices)

    print(f"[MockLSL] Config: {args.config}")
    print(f"[MockLSL] Devices: {[d['label'] for d in devices]}")
    print(f"[MockLSL] Sample rate: {FS} Hz, Channels: {CHANNELS}")
    print(f"[MockLSL] Name template: {args.name_template!r}")

    outlets = []
    for dev in devices:
        suffix = mac4(dev['mac'])
        stream_name = args.name_template.format(
            label=dev['label'],
            serial=dev.get('serial', 'tbd'),
            mac=dev['mac'],
            mac4=suffix,
        )
        info = StreamInfo(
            name=stream_name,
            type='EEG',
            channel_count=4,
            nominal_srate=FS,
            channel_format='float32',
            source_id=f"mock-{dev['mac']}",
        )
        channels = info.desc().append_child("channels")
        for ch_name in CHANNELS:
            ch = channels.append_child("channel")
            ch.append_child_value("label", ch_name)
            ch.append_child_value("unit", "microvolts")
            ch.append_child_value("type", "EEG")

        outlet = StreamOutlet(info)
        outlets.append((dev, outlet))
        print(f"[MockLSL] Created outlet: {stream_name} (mac4={suffix})")

    print("[MockLSL] Streaming... Press Ctrl+C to stop.")

    start_time = time.time()
    chunk_count = 0
    last_log = 0
    deadline = start_time + args.duration if args.duration > 0 else math.inf

    try:
        while time.time() < deadline:
            for i, (_dev, outlet) in enumerate(outlets):
                pattern = args.dominant_pattern.strip().lower()
                if pattern == 'legacy':
                    # Old behavior: only theta/alpha injected; beta/gamma mainly comes from noise/jaw.
                    alpha = 0.5 + (i % 12) * 0.25
                    eeg = generate_eeg(
                        alpha_power=alpha,
                        noise_level=float(args.noise_level),
                        blink_prob=float(args.blink_prob),
                        jaw_prob=float(args.jaw_prob),
                    )
                else:
                    # Explicitly control dominant band per device so rhythm_match produces edges
                    # on theta/alpha/beta/gamma (not only beta).
                    dominant_cycle = ['theta', 'alpha', 'beta', 'gamma']
                    dominant_band = dominant_cycle[i % len(dominant_cycle)]
                    eeg = generate_eeg_multiband(
                        dominant_band=dominant_band,
                        dominant_amp=float(args.dominant_amp),
                        baseline_amp=float(args.baseline_amp),
                        noise_level=float(args.noise_level),
                        blink_prob=float(args.blink_prob),
                        jaw_prob=float(args.jaw_prob),
                    )
                outlet.push_chunk(eeg.tolist())
                chunk_count += 1

            time.sleep(1.0)  # one second of data per outlet per loop

            elapsed = time.time() - start_time
            if int(elapsed) != last_log and int(elapsed) % 5 == 0:
                last_log = int(elapsed)
                print(f"[MockLSL] Elapsed: {elapsed:.1f}s, chunks: {chunk_count}, "
                      f"outlets: {len(outlets)}", flush=True)

    except KeyboardInterrupt:
        print("\n[MockLSL] Stopped (SIGINT).")

    print(f"[MockLSL] Done. Total chunks: {chunk_count}.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
