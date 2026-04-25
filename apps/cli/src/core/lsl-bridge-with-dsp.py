#!/usr/bin/env python3
"""
LSL Bridge + DSP for Neiry EEG devices
Receives JSON data via stdin, pushes to LSL streams,
and computes/sends band-power OSC in the same process.

This avoids Windows liblsl multicast discovery conflicts
that occur when multiple processes use LSL simultaneously.
"""

import sys
import json
import pylsl
import threading
import time
import argparse
from collections import defaultdict
from dataclasses import dataclass
from typing import Optional

import numpy as np
from pythonosc.udp_client import SimpleUDPClient

# ---------------------------------------------------------------------------
# Configuration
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
# DSP Engine — same as lsl-bandpower-osc.py
# ---------------------------------------------------------------------------

@dataclass
class BandPowerEngine:
    """FFT-based band-power calculator with relative power normalization."""

    fs: int = FS
    window_sec: float = 4.0
    fft_window_name: str = "hann"

    def __post_init__(self):
        self.n_win: int = int(self.window_sec * self.fs)
        self._buffer: np.ndarray = np.zeros(self.n_win, dtype=np.float64)
        self._filled: int = 0
        self._fft_win: np.ndarray = self._make_window(self.n_win)
        self._band_masks: dict[str, np.ndarray] = {}
        self._update_band_masks()
        self.abs_powers: dict[str, float] = {b: 0.0 for b in BANDS}
        self.rel_powers: dict[str, float] = {b: 0.0 for b in BANDS}
        self._ema: dict[str, float] = {b: 0.0 for b in BANDS}
        self.ema_lambda: float = 0.3
        self.is_ready: bool = False
        self.update_count: int = 0

    def _make_window(self, n: int) -> np.ndarray:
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
        self.update_count += 1
        n_win = self.n_win
        windowed = self._buffer * self._fft_win
        fft_vals = np.fft.rfft(windowed)
        power_bins = np.abs(fft_vals) ** 2
        scale = 2.0 / (n_win * n_win)

        total_power = 0.0
        for band_name, mask in self._band_masks.items():
            abs_power = float(scale * np.sum(power_bins[mask]))
            self.abs_powers[band_name] = abs_power
            total_power += abs_power

        total_power = max(total_power, 1e-12)

        for band_name in BANDS:
            rel_val = self.abs_powers[band_name] / total_power
            self._ema[band_name] += self.ema_lambda * (
                rel_val - self._ema[band_name]
            )
            self.rel_powers[band_name] = self._ema[band_name]

    def reset(self) -> None:
        self._buffer[:] = 0.0
        self._filled = 0
        self.is_ready = False
        self.update_count = 0
        for band in BANDS:
            self.abs_powers[band] = 0.0
            self.rel_powers[band] = 0.0
            self._ema[band] = 0.0


# ---------------------------------------------------------------------------
# Per-device processor (LSL outlet + DSP + sample buffer)
# ---------------------------------------------------------------------------

class DeviceProcessor:
    """Manages one device: LSL outlet, sample buffer, DSP engine."""

    def __init__(
        self,
        device_id: str,
        device_name: str,
        channels: list[str],
        sample_rate: int,
        serial: Optional[str] = None,
    ):
        self.device_id = device_id
        self.device_name = device_name
        self.channels = channels
        self.sample_rate = sample_rate
        self.serial = serial

        # Create LSL outlet
        stream_name = f"Neiry-{device_name}"
        info = pylsl.StreamInfo(
            stream_name,
            "EEG",
            len(channels),
            sample_rate,
            "float32",
            device_id
        )
        desc = info.desc()
        chns = desc.append_child("channels")
        for ch in channels:
            ch_el = chns.append_child("channel")
            ch_el.append_child_value("label", ch)
            ch_el.append_child_value("unit", "microvolts")
            ch_el.append_child_value("type", "EEG")
        desc.append_child_value("manufacturer", "Neiry")
        desc.append_child_value("model", device_name)
        if serial:
            desc.append_child_value("serial_number", serial)
        scaling = desc.append_child("scaling")
        scaling.append_child_value("voltage_range", "2.4")
        scaling.append_child_value("gain", "6")
        scaling.append_child_value("reference_voltage", "8388607")

        self.outlet = pylsl.StreamOutlet(info)
        self.stream_name = stream_name

        # DSP engine
        self.engine = BandPowerEngine(fs=sample_rate, window_sec=4.0)
        self.engine.ema_lambda = 0.3

        # Sample accumulator for DSP
        self._accumulator: list[np.ndarray] = []
        self._acc_count: int = 0

        self.last_activity = time.time()
        self.created_at = time.time()

    def push_sample(self, samples: dict, timestamp=None):
        """Push sample to LSL and accumulate for DSP."""
        self.last_activity = time.time()
        values = [samples.get(ch, 0.0) for ch in self.channels]
        if timestamp:
            self.outlet.push_sample(values, timestamp)
        else:
            self.outlet.push_sample(values)

        # Accumulate for DSP (average across channels)
        avg_value = float(np.mean(values))
        self._accumulator.append(np.array([avg_value]))
        self._acc_count += 1

    def process_dsp(self) -> bool:
        """Run DSP on accumulated samples. Returns True if powers updated."""
        if not self._accumulator:
            return False
        data = np.concatenate(self._accumulator)
        self._accumulator = []
        self._acc_count = 0
        return self.engine.push_samples(data)

    def get_band_powers(self, bands: list[str]) -> dict[str, float]:
        return {
            band: self.engine.rel_powers.get(band, 0.0)
            for band in bands
        }

    def get_device_id_short(self) -> str:
        short = self.device_id[-6:] if len(self.device_id) >= 6 else self.device_id
        return short.replace(":", "").replace("-", "").lower() or "unknown"


# ---------------------------------------------------------------------------
# OSC Sender
# ---------------------------------------------------------------------------

class OSCSender:
    def __init__(self, host: str = "127.0.0.1", port: int = 7002):
        self.client = SimpleUDPClient(host, port)
        self.host = host
        self.port = port

    def send_device_bands(self, device_id: str, bands: dict[str, float]) -> None:
        for band, value in bands.items():
            addr = f"/neiry/{device_id}/{band}"
            self.client.send_message(addr, float(value))

    def send_aggregate(self, band_name: str, avg_value: float) -> None:
        addr = f"/neiry/all/{band_name}"
        self.client.send_message(addr, float(avg_value))


# ---------------------------------------------------------------------------
# Bridge + DSP main class
# ---------------------------------------------------------------------------

class LSLBridgeDSP:
    def __init__(self, osc_host="127.0.0.1", osc_port=7002,
                 bands=None, window_sec=4.0, ema=0.3, rate=30.0,
                 enable_sync=True, sync_history=30):
        self.devices: dict[str, DeviceProcessor] = {}
        self.lock = threading.Lock()
        self.running = True
        self.start_time = time.time()

        # OSC
        self.osc = OSCSender(osc_host, osc_port)
        self.bands = bands or DEFAULT_BANDS
        self.rate = rate
        self.dt = 1.0 / rate

        # Inter-sync
        self.enable_sync = enable_sync
        self.sync_history = sync_history  # Number of samples for correlation
        self._sync_buffers: dict[str, dict[str, list[float]]] = {}  # device -> band -> [values]

        # DSP thread
        self._dsp_thread: Optional[threading.Thread] = None

    def create_stream(self, device_id, device_name, channels, sample_rate, serial=None):
        with self.lock:
            if device_id in self.devices:
                return
            proc = DeviceProcessor(device_id, device_name, channels, sample_rate, serial)
            self.devices[device_id] = proc
            print(f"[LSL] Created stream: {proc.stream_name} ({len(channels)}ch @ {sample_rate}Hz)", file=sys.stderr)

    def push_sample(self, device_id, samples, timestamp=None):
        with self.lock:
            if device_id not in self.devices:
                return
            self.devices[device_id].push_sample(samples, timestamp)

    def destroy_stream(self, device_id):
        with self.lock:
            if device_id in self.devices:
                del self.devices[device_id]
                print(f"[LSL] Destroyed stream for {device_id}", file=sys.stderr)

    def get_stats(self):
        with self.lock:
            return {
                'outlets': len(self.devices),
                'uptime': time.time() - self.start_time,
            }

    def _compute_sync(self, devices: list[DeviceProcessor]) -> dict:
        """Compute band-power correlation between all device pairs."""
        if len(devices) < 2:
            return {}

        # Update sync buffers
        for proc in devices:
            did = proc.get_device_id_short()
            if did not in self._sync_buffers:
                self._sync_buffers[did] = {b: [] for b in self.bands}
            bands = proc.get_band_powers(self.bands)
            for band, val in bands.items():
                self._sync_buffers[did][band].append(val)
                if len(self._sync_buffers[did][band]) > self.sync_history:
                    self._sync_buffers[did][band].pop(0)

        # Compute correlations for each band
        sync_results: dict[str, dict[str, float]] = {}  # band -> pair_id -> correlation

        for band in self.bands:
            sync_results[band] = {}
            device_ids = [proc.get_device_id_short() for proc in devices]

            for i in range(len(devices)):
                for j in range(i + 1, len(devices)):
                    id_a = device_ids[i]
                    id_b = device_ids[j]
                    buf_a = self._sync_buffers.get(id_a, {}).get(band, [])
                    buf_b = self._sync_buffers.get(id_b, {}).get(band, [])

                    if len(buf_a) >= 5 and len(buf_b) >= 5:
                        # Use minimum length
                        n = min(len(buf_a), len(buf_b))
                        a = np.array(buf_a[-n:])
                        b = np.array(buf_b[-n:])

                        # Pearson correlation
                        if np.std(a) > 1e-9 and np.std(b) > 1e-9:
                            corr = float(np.corrcoef(a, b)[0, 1])
                            # Map [-1, 1] to [0, 1]
                            corr = (corr + 1.0) / 2.0
                        else:
                            corr = 0.0

                        pair_id = f"{id_a}_{id_b}"
                        sync_results[band][pair_id] = corr

        return sync_results

    def _send_sync_osc(self, sync_results: dict) -> None:
        """Send synchrony metrics via OSC."""
        for band, pairs in sync_results.items():
            all_corrs = []
            for pair_id, corr in pairs.items():
                addr = f"/neiry/sync/{pair_id}/corr/{band}"
                self.osc.client.send_message(addr, float(corr))
                all_corrs.append(corr)

            # Global average
            if all_corrs:
                avg = sum(all_corrs) / len(all_corrs)
                self.osc.client.send_message(f"/neiry/sync/all/corr/{band}", float(avg))

    def _dsp_loop(self):
        """Background thread: process DSP and send OSC."""
        print(f"[DSP] Background thread started, rate={self.rate}Hz", file=sys.stderr)
        while self.running:
            t0 = time.time()

            with self.lock:
                devices = list(self.devices.values())

            # Process DSP for all devices
            any_updated = False
            for proc in devices:
                if proc.process_dsp():
                    any_updated = True

            # Send OSC — band powers
            all_values: dict[str, list[float]] = {b: [] for b in self.bands}

            for proc in devices:
                bands = proc.get_band_powers(self.bands)
                device_short = proc.get_device_id_short()
                self.osc.send_device_bands(device_short, bands)
                for band, val in bands.items():
                    all_values[band].append(val)

            # Send aggregate
            for band, values in all_values.items():
                if values:
                    avg = sum(values) / len(values)
                    self.osc.send_aggregate(band, avg)

            # Send inter-sync
            if self.enable_sync and len(devices) >= 2:
                sync_results = self._compute_sync(devices)
                self._send_sync_osc(sync_results)

            # Throttle
            elapsed = time.time() - t0
            sleep_time = self.dt - elapsed
            if sleep_time > 0:
                time.sleep(sleep_time)

        print("[DSP] Background thread stopped", file=sys.stderr)

    def start_dsp_thread(self):
        self._dsp_thread = threading.Thread(target=self._dsp_loop, daemon=True)
        self._dsp_thread.start()

    def stop_dsp_thread(self):
        self.running = False
        if self._dsp_thread:
            self._dsp_thread.join(timeout=2.0)


# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------

def main():
    parser = argparse.ArgumentParser(description="LSL Bridge + DSP for Neiry EEG")
    parser.add_argument("--osc-host", default="127.0.0.1")
    parser.add_argument("--osc-port", type=int, default=7002)
    parser.add_argument("--bands", nargs="+", default=DEFAULT_BANDS, choices=list(BANDS.keys()))
    parser.add_argument("--window", type=float, default=4.0)
    parser.add_argument("--ema", type=float, default=0.3)
    parser.add_argument("--rate", type=float, default=30.0)
    args = parser.parse_args()

    bridge = LSLBridgeDSP(
        osc_host=args.osc_host,
        osc_port=args.osc_port,
        bands=args.bands,
        window_sec=args.window,
        ema=args.ema,
        rate=args.rate,
    )
    bridge.start_dsp_thread()

    print("[LSL Bridge] Ready", file=sys.stderr)
    print(f"[OSC] Sending to {args.osc_host}:{args.osc_port}", file=sys.stderr)
    print(f"[OSC] Bands: {', '.join(args.bands)}", file=sys.stderr)

    try:
        for line in sys.stdin:
            line = line.strip()
            if not line:
                continue

            try:
                msg = json.loads(line)
                cmd = msg.get('cmd')

                if cmd == 'create':
                    bridge.create_stream(
                        msg['device_id'],
                        msg['device_name'],
                        msg['channels'],
                        msg['sample_rate'],
                        msg.get('serial')
                    )
                elif cmd == 'push':
                    bridge.push_sample(
                        msg['device_id'],
                        msg['samples'],
                        msg.get('timestamp')
                    )
                elif cmd == 'destroy':
                    bridge.destroy_stream(msg['device_id'])
                elif cmd == 'stats':
                    stats = bridge.get_stats()
                    print(json.dumps(stats), file=sys.stdout)
                    sys.stdout.flush()
                elif cmd == 'exit':
                    break

            except json.JSONDecodeError:
                print(f"[LSL Bridge] Invalid JSON: {line}", file=sys.stderr)
            except Exception as e:
                print(f"[LSL Bridge] Error: {e}", file=sys.stderr)

    except KeyboardInterrupt:
        pass

    bridge.stop_dsp_thread()
    print("[LSL Bridge] Exiting", file=sys.stderr)


if __name__ == '__main__':
    main()
