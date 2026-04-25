#!/usr/bin/env python3
"""
lsl-intersync-osc.py  --  Real-time inter-brain synchrony processor with OSC output.

Reads LSL streams from multiple Neiry Headband devices, computes
inter-brain neural synchrony metrics (PLV, wPLI, Coherence) for each
pair of participants, per frequency band, and sends the synchrony
matrix via OSC.

Based on hyperscanning / dual-EEG research literature:
  - PLV:  Lachaux et al. (1999)  -- phase-locking value
  - wPLI: Vinck et al. (2011)    -- weighted phase-lag index
  - COH:  standard magnitude-squared coherence

Usage:
    python lsl-intersync-osc.py
    python lsl-intersync-osc.py --metric wpli --bands alpha --window 4
    python lsl-intersync-osc.py --osc-host 127.0.0.1 --osc-port 7001

OSC Output (per pair, per band):
    /neiry/sync/<idA>_<idB>/<metric>/<band>   <float>  [0.0, 1.0]

OSC Output (global average):
    /neiry/sync/all/<metric>/<band>           <float>  [0.0, 1.0]

OSC Output (matrix as blob — one value per pair, flattened):
    /neiry/sync/matrix/<metric>/<band>        <list>   [N*(N-1)/2 values]

Metrics:
    plv   -- Phase Locking Value (sensitive to volume conduction)
    wpli  -- weighted Phase Lag Index (robust to volume conduction)
    coh   -- Magnitude-squared Coherence (amplitude + phase)
"""

from __future__ import annotations

import argparse
import sys
import time
from dataclasses import dataclass, field
from typing import Optional

import numpy as np
from pylsl import StreamInlet, resolve_streams
from pythonosc.udp_client import SimpleUDPClient
from scipy import signal as scipy_signal

# ---------------------------------------------------------------------------
# Configuration
# ---------------------------------------------------------------------------

FS: int = 250

BANDS: dict[str, tuple[float, float]] = {
    "theta": (4.0, 8.0),
    "alpha": (8.0, 13.0),
    "beta": (13.0, 30.0),
    "gamma": (30.0, 45.0),
}

DEFAULT_BANDS: list[str] = ["theta", "alpha", "beta", "gamma"]


# ---------------------------------------------------------------------------
# Synchrony metrics
# ---------------------------------------------------------------------------

def plv(signal_a: np.ndarray, signal_b: np.ndarray, fs: int, f_low: float, f_high: float) -> float:
    """
    Phase Locking Value (Lachaux et al., 1999).

    PLV = |<e^(i * dphi)>|  where dphi = phi_a - phi_b

    Range: [0, 1].  0 = random phase, 1 = perfect phase locking.
    Sensitive to volume conduction (zero-lag coupling).
    """
    # Band-pass filter both signals
    sos = scipy_signal.butter(4, [f_low, f_high], btype="band", fs=fs, output="sos")
    filt_a = scipy_signal.sosfiltfilt(sos, signal_a)
    filt_b = scipy_signal.sosfiltfilt(sos, signal_b)

    # Instantaneous phase via Hilbert
    phase_a = np.angle(scipy_signal.hilbert(filt_a))
    phase_b = np.angle(scipy_signal.hilbert(filt_b))

    # Phase difference
    dphi = phase_a - phase_b

    # PLV = |mean(e^(i * dphi))|
    plv_val = float(np.abs(np.mean(np.exp(1j * dphi))))
    return plv_val


def wpli(signal_a: np.ndarray, signal_b: np.ndarray, fs: int, f_low: float, f_high: float) -> float:
    """
    weighted Phase Lag Index (Vinck et al., 2011).

    wPLI = |E[|Im(S)| * sgn(Im(S))]| / E[|Im(S)|]
    where S = cross-spectrum, Im = imaginary part.

    Range: [0, 1].  Robust to volume conduction (ignores zero-lag).
    """
    sos = scipy_signal.butter(4, [f_low, f_high], btype="band", fs=fs, output="sos")
    filt_a = scipy_signal.sosfiltfilt(sos, signal_a)
    filt_b = scipy_signal.sosfiltfilt(sos, signal_b)

    phase_a = np.angle(scipy_signal.hilbert(filt_a))
    phase_b = np.angle(scipy_signal.hilbert(filt_b))

    dphi = phase_a - phase_b
    imag_part = np.sin(dphi)  # Im(e^(i*dphi))

    numerator = np.abs(np.mean(np.abs(imag_part) * np.sign(imag_part)))
    denominator = np.mean(np.abs(imag_part))

    if denominator < 1e-12:
        return 0.0
    return float(numerator / denominator)


def coherence(signal_a: np.ndarray, signal_b: np.ndarray, fs: int, f_low: float, f_high: float) -> float:
    """
    Magnitude-squared coherence averaged over the frequency band.

    Coh(f) = |Pxy(f)|^2 / (Pxx(f) * Pyy(f))

    Range: [0, 1].  Measures linear relationship (amplitude + phase).
    """
    # Welch cross-spectral density
    f_vals, pxy = scipy_signal.csd(signal_a, signal_b, fs=fs, nperseg=min(256, len(signal_a) // 4))
    _, pxx = scipy_signal.welch(signal_a, fs=fs, nperseg=min(256, len(signal_a) // 4))
    _, pyy = scipy_signal.welch(signal_b, fs=fs, nperseg=min(256, len(signal_b) // 4))

    # Coherence per frequency bin
    coh = np.abs(pxy) ** 2 / (pxx * pyy + 1e-12)

    # Average over the target band
    band_mask = (f_vals >= f_low) & (f_vals <= f_high)
    if not np.any(band_mask):
        return 0.0
    return float(np.mean(coh[band_mask]))


METRICS: dict[str, callable] = {
    "plv": plv,
    "wpli": wpli,
    "coh": coherence,
}


# ---------------------------------------------------------------------------
# Per-device circular buffer
# ---------------------------------------------------------------------------

@dataclass
class DeviceBuffer:
    """Circular buffer for one device's multi-channel EEG."""

    device_id: str
    fs: int = FS
    window_sec: float = 4.0

    n_win: int = field(init=False)
    _buffer: np.ndarray = field(init=False)
    _filled: int = field(init=False)
    is_ready: bool = False

    def __post_init__(self):
        self.n_win = int(self.window_sec * self.fs)
        self._buffer = np.zeros((self.n_win, 4), dtype=np.float64)  # 4 channels
        self._filled = 0

    def push(self, samples: np.ndarray) -> bool:
        """
        Push new samples.  samples shape: (n_samples, n_channels) or (n_samples,).
        Returns True if buffer is full.
        """
        if samples.ndim == 1:
            samples = samples.reshape(-1, 1)

        n = len(samples)
        n_ch = samples.shape[1]

        if n >= self.n_win:
            self._buffer[:] = samples[-self.n_win :, :n_ch]
            self._filled = self.n_win
        else:
            self._buffer[:-n, :] = self._buffer[n:, :]
            self._buffer[-n:, :n_ch] = samples[:, :n_ch]
            self._filled = min(self._filled + n, self.n_win)

        if self._filled >= self.n_win and not self.is_ready:
            self.is_ready = True

        return self.is_ready

    def get_avg_signal(self) -> np.ndarray:
        """Return channel-averaged signal (n_win,) from the buffer."""
        if not self.is_ready:
            return np.array([])
        # Average across channels that have data
        return np.mean(self._buffer, axis=1)

    def reset(self) -> None:
        self._buffer[:] = 0.0
        self._filled = 0
        self.is_ready = False


# ---------------------------------------------------------------------------
# Inter-brain synchrony engine
# ---------------------------------------------------------------------------

class InterSyncEngine:
    """
    Computes pairwise inter-brain synchrony matrices across all devices.
    """

    def __init__(
        self,
        fs: int = FS,
        window_sec: float = 4.0,
        metrics: list[str] | None = None,
        bands: list[str] | None = None,
    ):
        self.fs = fs
        self.window_sec = window_sec
        self.metrics = metrics or ["wpli"]
        self.bands = bands or list(BANDS.keys())

        # Device ID -> buffer
        self.buffers: dict[str, DeviceBuffer] = {}

        # Results: metric -> band -> (device_i, device_j) -> value
        self.matrices: dict[str, dict[str, dict[tuple[str, str], float]]] = {
            m: {b: {} for b in self.bands} for m in self.metrics
        }

        # Sliding normalization history per pair per metric per band
        self._history: dict[str, dict[str, dict[tuple[str, str], list[float]]]] = {
            m: {b: {} for b in self.bands} for m in self.metrics
        }
        self._norm_window: int = 100

        # Normalized results
        self.norm_matrices: dict[str, dict[str, dict[tuple[str, str], float]]] = {
            m: {b: {} for b in self.bands} for m in self.metrics
        }

    def register_device(self, device_id: str) -> None:
        """Add a new device to track."""
        if device_id not in self.buffers:
            self.buffers[device_id] = DeviceBuffer(device_id, self.fs, self.window_sec)
            # Initialize pair histories
            for existing_id in self.buffers:
                if existing_id == device_id:
                    continue
                pair = tuple(sorted([device_id, existing_id]))
                for m in self.metrics:
                    for b in self.bands:
                        self._history[m][b].setdefault(pair, [])

    def push(self, device_id: str, samples: np.ndarray) -> bool:
        """Push samples for a device. Returns True if sync computed."""
        if device_id not in self.buffers:
            self.register_device(device_id)

        ready = self.buffers[device_id].push(samples)
        if not ready:
            return False

        # Check if ALL devices are ready
        if not all(b.is_ready for b in self.buffers.values()):
            return False

        self._compute_all_pairs()
        return True

    def _compute_all_pairs(self) -> None:
        """Compute synchrony for all device pairs, all metrics, all bands."""
        device_ids = list(self.buffers.keys())
        n_dev = len(device_ids)

        if n_dev < 2:
            return

        # Get averaged signals for all devices
        signals: dict[str, np.ndarray] = {}
        for did in device_ids:
            sig = self.buffers[did].get_avg_signal()
            if len(sig) == 0:
                return
            signals[did] = sig

        # Pairwise computation
        for i in range(n_dev):
            for j in range(i + 1, n_dev):
                id_a = device_ids[i]
                id_b = device_ids[j]
                pair = tuple(sorted([id_a, id_b]))
                sig_a = signals[id_a]
                sig_b = signals[id_b]

                for metric_name in self.metrics:
                    metric_fn = METRICS[metric_name]
                    for band_name in self.bands:
                        f_low, f_high = BANDS[band_name]
                        try:
                            val = metric_fn(sig_a, sig_b, self.fs, f_low, f_high)
                        except Exception:
                            val = 0.0

                        self.matrices[metric_name][band_name][pair] = val

                        # Sliding-window normalization
                        hist = self._history[metric_name][band_name].setdefault(pair, [])
                        hist.append(val)
                        if len(hist) > self._norm_window:
                            hist.pop(0)

                        norm_max = max(hist) if hist else 1e-12
                        norm_max = max(norm_max, 1e-12)
                        self.norm_matrices[metric_name][band_name][pair] = float(
                            np.clip(val / norm_max, 0.0, 1.0)
                        )

    def get_pair_value(
        self,
        metric: str,
        band: str,
        id_a: str,
        id_b: str,
        normalized: bool = True,
    ) -> float:
        """Get synchrony value for a specific pair."""
        pair = tuple(sorted([id_a, id_b]))
        src = self.norm_matrices if normalized else self.matrices
        return src.get(metric, {}).get(band, {}).get(pair, 0.0)

    def get_matrix(self, metric: str, band: str, normalized: bool = True) -> dict[tuple[str, str], float]:
        """Get full synchrony matrix for a metric/band."""
        src = self.norm_matrices if normalized else self.matrices
        return src.get(metric, {}).get(band, {}).copy()

    def get_global_avg(self, metric: str, band: str, normalized: bool = True) -> float:
        """Average synchrony across all pairs."""
        mat = self.get_matrix(metric, band, normalized)
        if not mat:
            return 0.0
        return sum(mat.values()) / len(mat)

    def device_count(self) -> int:
        return len(self.buffers)

    def reset(self) -> None:
        for buf in self.buffers.values():
            buf.reset()
        self.matrices = {m: {b: {} for b in self.bands} for m in self.metrics}
        self.norm_matrices = {m: {b: {} for b in self.bands} for m in self.metrics}
        self._history = {m: {b: {} for b in self.bands} for m in self.metrics}


# ---------------------------------------------------------------------------
# OSC Sender
# ---------------------------------------------------------------------------

class SyncOSCSender:
    """Sends inter-brain synchrony matrices via OSC."""

    def __init__(self, host: str = "127.0.0.1", port: int = 7001):
        self.client = SimpleUDPClient(host, port)
        self.host = host
        self.port = port

    def send_pair(self, id_a: str, id_b: str, metric: str, band: str, value: float) -> None:
        """Send /neiry/sync/<idA>_<idB>/<metric>/<band> <value>."""
        pair_str = f"{id_a}_{id_b}"
        addr = f"/neiry/sync/{pair_str}/{metric}/{band}"
        self.client.send_message(addr, float(value))

    def send_global(self, metric: str, band: str, avg_value: float) -> None:
        """Send /neiry/sync/all/<metric>/<band> <avg_value>."""
        addr = f"/neiry/sync/all/{metric}/{band}"
        self.client.send_message(addr, float(avg_value))

    def send_matrix(self, metric: str, band: str, values: list[float]) -> None:
        """Send /neiry/sync/matrix/<metric>/<band> <list_of_values>."""
        addr = f"/neiry/sync/matrix/{metric}/{band}"
        self.client.send_message(addr, values)


# ---------------------------------------------------------------------------
# Main runtime
# ---------------------------------------------------------------------------

def resolve_eeg_streams(timeout: float = 5.0, max_retries: int = 30, retry_interval: float = 2.0) -> list[StreamInlet]:
    """Resolve LSL EEG streams with retry logic.

    Retries until streams are found or max_retries exhausted.
    """
    for attempt in range(max_retries):
        print(f"[LSL] Resolving streams (attempt {attempt + 1}/{max_retries}, timeout={timeout}s)...")
        streams = resolve_streams(timeout)

        inlets = []
        for s in streams:
            name = s.name()
            type_ = s.type()
            source_id = s.source_id()
            if "neiry" in name.lower() or type_.lower() == "eeg":
                inlet = StreamInlet(s)
                inlets.append(inlet)
                print(
                    f"  -> {name} | type={type_} | "
                    f"channels={s.channel_count()} | srate={s.nominal_srate():.0f} | "
                    f"source={source_id}"
                )

        if inlets:
            print(f"[LSL] Connected to {len(inlets)} stream(s).")
            return inlets

        if attempt < max_retries - 1:
            print(f"[LSL] No streams found. Retrying in {retry_interval}s...")
            time.sleep(retry_interval)

    print("[LSL] No EEG/Neiry streams found after all retries.")
    return []


def make_device_id(inlet: StreamInlet) -> str:
    """Short device ID from LSL source_id."""
    source = inlet.info().source_id()
    short = source[-6:] if len(source) >= 6 else source
    short = short.replace(":", "").replace("-", "").lower()
    return short or "unknown"


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Inter-brain synchrony: LSL -> DSP -> OSC",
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
        "--metrics", nargs="+", default=["wpli"],
        choices=list(METRICS.keys()),
        help="Synchrony metrics (default: wpli)",
    )
    parser.add_argument(
        "--bands", nargs="+", default=DEFAULT_BANDS,
        choices=list(BANDS.keys()),
        help=f"Frequency bands (default: {' '.join(DEFAULT_BANDS)})",
    )
    parser.add_argument(
        "--window", type=float, default=4.0,
        help="Analysis window in seconds (default: 4.0)",
    )
    parser.add_argument(
        "--rate", type=float, default=10.0,
        help="OSC send rate in Hz (default: 10)",
    )
    parser.add_argument(
        "--lsl-timeout", type=float, default=5.0,
        help="LSL discovery timeout (default: 5.0)",
    )
    parser.add_argument(
        "--raw", action="store_true",
        help="Send raw (non-normalized) values",
    )
    args = parser.parse_args()

    # Resolve streams (with retry)
    inlets = resolve_eeg_streams(args.lsl_timeout)
    if not inlets:
        print("[ERROR] No LSL streams after retries. Start EEG streaming first.")
        return 1

    if len(inlets) < 2:
        print(f"[WARNING] Only {len(inlets)} device connected. Need >= 2 for synchrony.")
        print("[WARNING] Module will wait for more devices...")

    # Map inlet -> device_id
    device_map: dict[StreamInlet, str] = {}
    for inlet in inlets:
        device_map[inlet] = make_device_id(inlet)

    # Engine
    engine = InterSyncEngine(
        fs=FS,
        window_sec=args.window,
        metrics=args.metrics,
        bands=args.bands,
    )
    for did in device_map.values():
        engine.register_device(did)

    # OSC
    osc = SyncOSCSender(args.osc_host, args.osc_port)
    print(f"[OSC] Sending to {args.osc_host}:{args.osc_port}")
    print(f"[OSC] Pairs: /neiry/sync/<idA>_<idB>/<metric>/<band>")
    print(f"[OSC] Global: /neiry/sync/all/<metric>/<band>")
    print(f"[OSC] Matrix: /neiry/sync/matrix/<metric>/<band>")

    dt = 1.0 / args.rate
    normalized = not args.raw
    print(f"[RUN] Starting at {args.rate} Hz. Press Ctrl+C to stop.\n")

    try:
        while True:
            t0 = time.time()

            # Poll all inlets
            for inlet, did in device_map.items():
                samples, _ = inlet.pull_chunk(max_samples=1024, timeout=0.0)
                if samples:
                    data = np.array(samples, dtype=np.float64)
                    engine.push(did, data)

            # Send OSC
            for metric in args.metrics:
                for band in args.bands:
                    # Per-pair values
                    mat = engine.get_matrix(metric, band, normalized)
                    values: list[float] = []
                    for (id_a, id_b), val in mat.items():
                        osc.send_pair(id_a, id_b, metric, band, val)
                        values.append(float(val))

                    # Global average
                    avg = engine.get_global_avg(metric, band, normalized)
                    osc.send_global(metric, band, avg)

                    # Flattened matrix
                    if values:
                        osc.send_matrix(metric, band, values)

            # Throttle
            elapsed = time.time() - t0
            sleep_time = dt - elapsed
            if sleep_time > 0:
                time.sleep(sleep_time)

    except KeyboardInterrupt:
        print("\n[STOP] Interrupted by user.")

    for inlet in inlets:
        inlet.close_stream()

    print("[DONE] Streams closed.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
