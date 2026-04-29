#!/usr/bin/env python3
"""
lsl-bandpower-osc.py  —  Real-time EEG band-power processor with OSC output.

Reads LSL streams from all connected Neiry Headband devices, computes
normalized spectral band powers (theta, alpha, beta, gamma) per device,
averages across all EEG channels, and sends the results via OSC.

Based on NeuromandalaMath_v0.3 DSP engine (src/dsp/engine.py, src/dsp/config.py).

Usage:
    python lsl-bandpower-osc.py
    python lsl-bandpower-osc.py --osc-host 127.0.0.1 --osc-port 7000
    python lsl-bandpower-osc.py --bands theta alpha beta gamma --window 4

OSC Output (per device):
    /neiry/<device_id>/theta   <float>   [0.0, 1.0]
    /neiry/<device_id>/alpha   <float>   [0.0, 1.0]
    /neiry/<device_id>/beta    <float>   [0.0, 1.0]
    /neiry/<device_id>/gamma   <float>   [0.0, 1.0]

    /neiry/all/theta           <float>   averaged across devices
    /neiry/all/alpha           <float>   averaged across devices
    /neiry/all/beta            <float>   averaged across devices
    /neiry/all/gamma           <float>   averaged across devices

Device ID is derived from LSL stream source_id (last 6 chars of MAC).
"""

from __future__ import annotations

import argparse
import sys
import time
from dataclasses import dataclass
from typing import Optional

import numpy as np
from pylsl import StreamInlet, resolve_streams, resolve_byprop
from pythonosc.udp_client import SimpleUDPClient

# ---------------------------------------------------------------------------
# Configuration — matching Neuromandala v0.3 defaults
# ---------------------------------------------------------------------------

FS: int = 250  # Neiry Headband sample rate [Hz]

BANDS: dict[str, tuple[float, float]] = {
    "theta": (4.0, 8.0),
    "alpha": (8.0, 13.0),
    "beta": (13.0, 30.0),
    "gamma": (30.0, 45.0),
}

DEFAULT_BANDS: list[str] = ["theta", "alpha", "beta", "gamma"]


# ---------------------------------------------------------------------------
# DSP Engine — simplified SyncDSPEngine from Neuromandala
# ---------------------------------------------------------------------------

@dataclass
class BandPowerEngine:
    """
    FFT-based band-power calculator with relative power normalization.

    Computes absolute power (µV²) via FFT, then normalizes each band
    as a fraction of total power across all bands. Sum = 1.0.
    """

    fs: int = FS
    window_sec: float = 4.0          # FFT window length [s]
    fft_window_name: str = "hann"    # hann | hamming | blackman

    def __post_init__(self):
        self.n_win: int = int(self.window_sec * self.fs)
        self._buffer: np.ndarray = np.zeros(self.n_win, dtype=np.float64)
        self._filled: int = 0

        # Precompute FFT window
        self._fft_win: np.ndarray = self._make_window(self.n_win)

        # Precompute band masks for current window size
        self._band_masks: dict[str, np.ndarray] = {}
        self._update_band_masks()

        # Current absolute and relative values
        self.abs_powers: dict[str, float] = {b: 0.0 for b in BANDS}
        self.rel_powers: dict[str, float] = {b: 0.0 for b in BANDS}

        # EMA smoothing state
        self._ema: dict[str, float] = {b: 0.0 for b in BANDS}
        self.ema_lambda: float = 0.3

        self.is_ready: bool = False
        self.update_count: int = 0

    def _make_window(self, n: int) -> np.ndarray:
        """Return the requested window function."""
        w = self.fft_window_name.lower()
        if w == "hann":
            return np.hanning(n)
        if w == "hamming":
            return np.hamming(n)
        if w == "blackman":
            return np.blackman(n)
        if w == "rect":
            return np.ones(n)
        raise ValueError(f"Unknown window '{w}'")

    def _update_band_masks(self) -> None:
        """Rebuild FFT bin masks for each band."""
        freqs = np.fft.rfftfreq(self.n_win, d=1.0 / self.fs)
        for name, (f_low, f_high) in BANDS.items():
            mask = (freqs >= f_low) & (freqs <= f_high)
            if not np.any(mask):
                raise ValueError(
                    f"No FFT bins in band '{name}' [{f_low}, {f_high}] Hz "
                    f"with fs={self.fs}, N={self.n_win} "
                    f"(df={self.fs / self.n_win:.3f} Hz/bin)"
                )
            self._band_masks[name] = mask

    def push_samples(self, samples: np.ndarray) -> bool:
        """
        Push new samples into the circular buffer.

        Args:
            samples: 1-D array of EEG samples in µV (already averaged
                     across channels if multi-channel).

        Returns:
            True if a full window was available and powers were computed.
        """
        n = len(samples)
        if n >= self.n_win:
            self._buffer[:] = samples[-self.n_win :]
            self._filled = self.n_win
        else:
            self._buffer[:-n] = self._buffer[n:]
            self._buffer[-n:] = samples
            self._filled = min(self._filled + n, self.n_win)

        if self._filled < self.n_win:
            return False

        if not self.is_ready:
            self.is_ready = True

        self._compute()
        return True

    def _compute(self) -> None:
        """Compute band powers and normalize as fractions of total power."""
        self.update_count += 1
        n_win = self.n_win

        # Windowed FFT
        windowed = self._buffer * self._fft_win
        fft_vals = np.fft.rfft(windowed)
        power_bins = np.abs(fft_vals) ** 2

        # Scale: 2/N² gives physically correct power in µV²
        scale = 2.0 / (n_win * n_win)

        # Compute absolute powers for all bands
        total_power = 0.0
        for band_name, mask in self._band_masks.items():
            abs_power = float(scale * np.sum(power_bins[mask]))
            self.abs_powers[band_name] = abs_power
            total_power += abs_power

        # Normalize as fractions of total (relative power)
        # total_power > 0 guaranteed if signal is non-zero
        total_power = max(total_power, 1e-12)

        for band_name in BANDS:
            rel_val = self.abs_powers[band_name] / total_power

            # EMA smoothing
            self._ema[band_name] += self.ema_lambda * (
                rel_val - self._ema[band_name]
            )
            self.rel_powers[band_name] = self._ema[band_name]

    def reset(self) -> None:
        """Reset engine to cold-start state."""
        self._buffer[:] = 0.0
        self._filled = 0
        self.is_ready = False
        self.update_count = 0
        for band in BANDS:
            self.abs_powers[band] = 0.0
            self.rel_powers[band] = 0.0
            self._ema[band] = 0.0


# ---------------------------------------------------------------------------
# Per-device processor (multi-channel averaging + band power)
# ---------------------------------------------------------------------------

class DeviceProcessor:
    """
    Manages one LSL inlet: pulls samples, averages channels, runs DSP.
    """

    def __init__(
        self,
        inlet: StreamInlet,
        device_id: str,
        engine: BandPowerEngine,
    ):
        self.inlet = inlet
        self.device_id = device_id
        self.engine = engine

        # LSL stream info
        info = inlet.info()
        self.name = info.name()
        self.channel_count = info.channel_count()
        self.nominal_srate = info.nominal_srate()

        # Samples accumulated between engine updates
        self._accumulator: list[np.ndarray] = []
        self._acc_count: int = 0

    def poll(self, max_samples: int = 1024) -> bool:
        """
        Pull available samples from LSL and feed to DSP engine.

        Returns:
            True if the engine produced new band-power values.
        """
        samples, timestamps = self.inlet.pull_chunk(
            max_samples=max_samples,
            timeout=0.0,
        )
        if not samples:
            return False

        # samples is list of lists; convert to numpy array
        data = np.array(samples, dtype=np.float64)  # (n_samples, n_channels)

        # Average across all EEG channels (Neiry sends O1, T3, T4, O2)
        if data.ndim == 2 and data.shape[1] > 1:
            data = np.mean(data, axis=1)
        elif data.ndim == 2:
            data = data[:, 0]

        # Push to engine (it handles its own internal buffering)
        updated = self.engine.push_samples(data)
        return updated

    def get_band_powers(self, bands: list[str]) -> dict[str, float]:
        """Return current relative band powers for requested bands."""
        return {
            band: self.engine.rel_powers.get(band, 0.0)
            for band in bands
        }


# ---------------------------------------------------------------------------
# OSC Sender
# ---------------------------------------------------------------------------

class OSCSender:
    """Sends band-power values to an OSC receiver."""

    def __init__(self, host: str = "127.0.0.1", port: int = 7000):
        self.client = SimpleUDPClient(host, port)
        self.host = host
        self.port = port

    def send_device_bands(
        self,
        device_id: str,
        bands: dict[str, float],
    ) -> None:
        """Send /neiry/<device_id>/<band> <value> for each band."""
        for band, value in bands.items():
            addr = f"/neiry/{device_id}/{band}"
            self.client.send_message(addr, float(value))

    def send_aggregate(
        self,
        band_name: str,
        avg_value: float,
    ) -> None:
        """Send /neiry/all/<band> <avg_value>."""
        addr = f"/neiry/all/{band_name}"
        self.client.send_message(addr, float(avg_value))


# ---------------------------------------------------------------------------
# Main runtime
# ---------------------------------------------------------------------------

def resolve_neiry_streams(timeout: float = 1.0, max_retries: int = 60, retry_interval: float = 1.0) -> list[StreamInlet]:
    """Resolve all LSL streams with retry logic.

    Uses resolve_byprop('type', 'EEG') instead of resolve_streams()
    to work around Windows liblsl multicast discovery conflicts
    when multiple processes use LSL simultaneously.

    Collects streams across multiple attempts to find all devices,
    since resolve_byprop may only return a subset on each call
    due to multicast race conditions.
    """
    seen_sources: set[str] = set()
    all_inlets: list[StreamInlet] = []
    
    for attempt in range(max_retries):
        print(f"[LSL] Resolving streams (attempt {attempt + 1}/{max_retries}, timeout={timeout}s, found_so_far={len(all_inlets)})...", flush=True)
        try:
            # Use resolve_byprop instead of resolve_streams to avoid
            # multicast discovery conflicts on Windows
            streams = resolve_byprop('type', 'EEG', timeout=timeout)
        except Exception as e:
            print(f"[LSL] resolve_byprop error: {e}", flush=True)
            streams = []

        new_found = 0
        for s in streams:
            name = s.name()
            type_ = s.type()
            source_id = s.source_id()
            
            # Skip duplicates
            if source_id in seen_sources:
                continue
                
            # Accept EEG streams from Neiry or any EEG stream
            if "neiry" in name.lower() or type_.lower() == "eeg":
                try:
                    inlet = StreamInlet(s)
                    all_inlets.append(inlet)
                    seen_sources.add(source_id)
                    new_found += 1
                    print(
                        f"  -> {name} | type={type_} | "
                        f"channels={s.channel_count()} | srate={s.nominal_srate():.0f} | "
                        f"source={source_id}",
                        flush=True,
                    )
                except Exception as e:
                    print(f"[LSL] Failed to create inlet: {e}", flush=True)

        if new_found > 0:
            print(f"[LSL] Found {new_found} new stream(s), total={len(all_inlets)}.", flush=True)
            
        # If we have at least 1 stream and have tried a few times, proceed
        # (on Windows we may not find all streams due to multicast issues)
        if len(all_inlets) >= 1 and attempt >= 5:
            print(f"[LSL] Connected to {len(all_inlets)} stream(s) after {attempt + 1} attempts.", flush=True)
            return all_inlets
            
        # Also proceed if we found 3+ streams
        if len(all_inlets) >= 3:
            print(f"[LSL] Connected to {len(all_inlets)} stream(s).", flush=True)
            return all_inlets

        if attempt < max_retries - 1:
            print(f"[LSL] Retrying in {retry_interval}s...", flush=True)
            time.sleep(retry_interval)

    print(f"[LSL] Found {len(all_inlets)} stream(s) after all retries.", flush=True)
    return all_inlets


def make_device_id(inlet: StreamInlet) -> str:
    """Generate a short device ID from LSL source_id."""
    source = inlet.info().source_id()
    # Use last 6 chars, or full if shorter
    short = source[-6:] if len(source) >= 6 else source
    # Sanitize for OSC path
    short = short.replace(":", "").replace("-", "").lower()
    return short or "unknown"


def main() -> int:
    parser = argparse.ArgumentParser(
        description="EEG band-power processor: LSL -> DSP -> OSC",
    )
    parser.add_argument(
        "--osc-host", default="127.0.0.1",
        help="OSC receiver IP (default: 127.0.0.1)",
    )
    parser.add_argument(
        "--osc-port", type=int, default=7002,
        help="OSC receiver port (default: 7002)",
    )
    parser.add_argument(
        "--bands", nargs="+", default=DEFAULT_BANDS,
        choices=list(BANDS.keys()),
        help=f"Bands to compute (default: {' '.join(DEFAULT_BANDS)})",
    )
    parser.add_argument(
        "--window", type=float, default=4.0,
        help="FFT window length in seconds (default: 4.0)",
    )
    parser.add_argument(
        "--norm-window", type=int, default=300,
        help="Sliding normalization history length (default: 300)",
    )
    parser.add_argument(
        "--ema", type=float, default=0.3,
        help="EMA smoothing lambda [0,1] (default: 0.3)",
    )
    parser.add_argument(
        "--rate", type=float, default=30.0,
        help="OSC send rate in Hz (default: 30)",
    )
    parser.add_argument(
        "--lsl-timeout", type=float, default=0.5,
        help="LSL stream discovery timeout (default: 5.0)",
    )
    args = parser.parse_args()

    # Resolve LSL streams (with retry)
    inlets = resolve_neiry_streams(args.lsl_timeout)
    if not inlets:
        print("[ERROR] No LSL streams available after retries. Start EEG streaming first.")
        return 1

    # Create one DSP engine + processor per device
    processors: list[DeviceProcessor] = []
    for inlet in inlets:
        device_id = make_device_id(inlet)
        engine = BandPowerEngine(
            fs=FS,
            window_sec=args.window,
        )
        engine.ema_lambda = args.ema
        proc = DeviceProcessor(inlet, device_id, engine)
        processors.append(proc)
        print(f"[DSP] Device '{device_id}' -> channels={proc.channel_count}", flush=True)

    # OSC sender
    osc = OSCSender(args.osc_host, args.osc_port)
    print(f"[OSC] Sending to {args.osc_host}:{args.osc_port}")
    print(f"[OSC] Addresses: /neiry/<device_id>/{{{','.join(args.bands)}}}")
    print(f"[OSC] Aggregate: /neiry/all/{{{','.join(args.bands)}}}")

    # Main loop
    dt = 1.0 / args.rate
    print(f"[RUN] Starting at {args.rate} Hz. Press Ctrl+C to stop.\n")

    try:
        while True:
            t0 = time.time()

            # Poll all devices
            any_updated = False
            for proc in processors:
                if proc.poll():
                    any_updated = True

            # Send OSC for every device (throttled by loop rate)
            all_values: dict[str, list[float]] = {b: [] for b in args.bands}

            for proc in processors:
                bands = proc.get_band_powers(args.bands)
                osc.send_device_bands(proc.device_id, bands)
                for band, val in bands.items():
                    all_values[band].append(val)

            # Send aggregate averages
            for band, values in all_values.items():
                if values:
                    avg = sum(values) / len(values)
                    osc.send_aggregate(band, avg)

            # Throttle
            elapsed = time.time() - t0
            sleep_time = dt - elapsed
            if sleep_time > 0:
                time.sleep(sleep_time)

    except KeyboardInterrupt:
        print("\n[STOP] Interrupted by user.", flush=True)

    # Cleanup
    for proc in processors:
        proc.inlet.close_stream()

    print("[DONE] Streams closed.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
