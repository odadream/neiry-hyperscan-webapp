#!/usr/bin/env python3
"""
Test Bridge for Neiry EEG Pipeline Validation

Replaces BLE input with synthetic test signals from signal-generator.py.
Runs the same DSP + OSC pipeline as lsl-bridge-with-dsp.py but with
known ground-truth inputs for validation.

Usage:
    python test-bridge.py --signal sine_alpha --duration 30
    python test-bridge.py --signal sync_in_phase --devices 2 --duration 60
    python test-bridge.py --signal noise --packet-loss 0.1 --disconnect-at 20
"""

import sys
import json
import time
import argparse
import importlib.util
import threading
from pathlib import Path
from typing import Optional

import numpy as np

# Add tools directory to path
sys.path.insert(0, str(Path(__file__).parent / "tools"))

# Import signal-generator.py (has dashes in filename)
_sig_spec = importlib.util.spec_from_file_location(
    "signal_generator", Path(__file__).parent / "tools" / "signal-generator.py"
)
_signal_gen = importlib.util.module_from_spec(_sig_spec)
sys.modules["signal_generator"] = _signal_gen
_sig_spec.loader.exec_module(_signal_gen)
SignalType = _signal_gen.SignalType
StreamingTestSource = _signal_gen.StreamingTestSource
create_test_signal = _signal_gen.create_test_signal
# Import lsl-bridge-with-dsp.py (has dashes in filename)
import importlib.util
_spec = importlib.util.spec_from_file_location(
    "lsl_bridge_with_dsp", Path(__file__).parent / "lsl-bridge-with-dsp.py"
)
_lsl_dsp = importlib.util.module_from_spec(_spec)
sys.modules["lsl_bridge_with_dsp"] = _lsl_dsp
_spec.loader.exec_module(_lsl_dsp)
LSLBridgeDSP = _lsl_dsp.LSLBridgeDSP
OSCSender = _lsl_dsp.OSCSender


# ── Headset State Machine ─────────────────────────────────────────────────

class HeadsetState:
    """Simulated headset state with impedance-based on-head detection."""

    DISCONNECTED = "disconnected"
    PAIRED = "paired"           # BLE paired but not streaming
    IDLE = "idle"               # Streaming but not on head (high impedance)
    STREAMING = "streaming"     # Streaming and on head (low impedance)
    ERROR = "error"

    def __init__(self, device_id: str):
        self.device_id = device_id
        self.state = self.DISCONNECTED
        self.impedance = float('inf')  # Ohms, inf = off-head/disconnected
        self.battery = 100
        self.sample_count = 0
        self.last_packet_time = 0.0
        self._state_history: list[dict] = []

    def update(self, has_connection: bool, is_streaming: bool,
               impedance: float, timestamp: float):
        """Update state based on simulated conditions."""
        old_state = self.state

        if not has_connection:
            self.state = self.DISCONNECTED
        elif has_connection and not is_streaming:
            self.state = self.PAIRED
        elif is_streaming and impedance > 500_000:  # > 500 kOhm = off head
            self.state = self.IDLE
        elif is_streaming and impedance <= 500_000:
            self.state = self.STREAMING

        self.impedance = impedance
        self.last_packet_time = timestamp

        if old_state != self.state:
            self._state_history.append({
                "time": timestamp,
                "from": old_state,
                "to": self.state,
                "impedance": impedance,
            })
            print(f"[STATE] {self.device_id}: {old_state} -> {self.state} "
                  f"(Z={impedance/1000:.0f}kOhm)", flush=True)

    def get_info(self) -> dict:
        return {
            "device_id": self.device_id,
            "state": self.state,
            "impedance": self.impedance,
            "battery": self.battery,
            "sample_count": self.sample_count,
            "last_packet_time": self.last_packet_time,
        }


# ── Packet Loss Simulator ─────────────────────────────────────────────────

class PacketLossSimulator:
    """Simulates various network/BLE loss patterns."""

    def __init__(self, mode: str = "none", rate: float = 0.0,
                 burst_size: int = 0, disconnect_at: Optional[float] = None):
        self.mode = mode          # "none", "random", "burst", "periodic"
        self.rate = rate          # Loss probability (0.0-1.0)
        self.burst_size = burst_size
        self.disconnect_at = disconnect_at  # Seconds
        self._packet_count = 0
        self._lost_count = 0
        self._in_burst = 0
        self._start_time = time.time()
        self._is_disconnected = False

    def should_drop(self) -> bool:
        """Return True if this packet should be dropped."""
        self._packet_count += 1

        if self._is_disconnected:
            self._lost_count += 1
            return True

        # Scheduled disconnect
        if self.disconnect_at is not None:
            elapsed = time.time() - self._start_time
            if elapsed >= self.disconnect_at:
                if not self._is_disconnected:
                    self._is_disconnected = True
                    print(f"[PKT LOSS] Scheduled disconnect at {elapsed:.1f}s", flush=True)
                self._lost_count += 1
                return True

        if self.mode == "none":
            return False

        if self.mode == "random":
            drop = np.random.random() < self.rate
            if drop:
                self._lost_count += 1
            return drop

        if self.mode == "burst":
            if self._in_burst > 0:
                self._in_burst -= 1
                self._lost_count += 1
                return True
            if np.random.random() < self.rate:
                self._in_burst = self.burst_size - 1
                self._lost_count += 1
                return True
            return False

        if self.mode == "periodic":
            # Drop every Nth packet
            n = max(1, int(1.0 / self.rate))
            if self._packet_count % n == 0:
                self._lost_count += 1
                return True
            return False

        return False

    def get_stats(self) -> dict:
        elapsed = time.time() - self._start_time
        total = self._packet_count + self._lost_count
        return {
            "mode": self.mode,
            "rate": self.rate,
            "total_packets": total,
            "lost_packets": self._lost_count,
            "loss_percent": (self._lost_count / max(total, 1)) * 100,
            "is_disconnected": self._is_disconnected,
            "elapsed": elapsed,
        }


# ── Test Bridge ────────────────────────────────────────────────────────────

class TestBridge:
    """Bridge that injects synthetic signals instead of BLE."""

    def __init__(self, args):
        self.args = args
        self.devices: dict[str, HeadsetState] = {}
        self.loss_sim = PacketLossSimulator(
            mode=args.packet_loss_mode,
            rate=args.packet_loss_rate,
            burst_size=args.burst_size,
            disconnect_at=args.disconnect_at,
        )
        self.sources: dict[str, StreamingTestSource] = {}
        self.bridge_dsp = LSLBridgeDSP(
            osc_host=args.osc_host,
            osc_port=args.osc_port,
            bands=args.bands.split(","),
            window_sec=args.window,
            ema=args.ema,
            rate=args.rate,
            enable_sync=True,
        )
        self.running = True
        self._expected_powers: dict[str, dict[str, float]] = {}
        self._expected_sync: Optional[float] = None

    def setup_devices(self):
        """Create simulated devices with test signals."""
        sig_type = SignalType[self.args.signal.upper()]

        for i in range(self.args.devices):
            device_id = f"test-{i:04d}"
            device_name = f"TestHeadband-{i+1}"

            # Create headset state
            state = HeadsetState(device_id)
            state.state = HeadsetState.STREAMING  # Start streaming
            self.devices[device_id] = state

            # Create signal source
            source = StreamingTestSource(sig_type, fs=250, chunk_size=10)
            self.sources[device_id] = source
            self._expected_powers[device_id] = source.expected_powers
            if source.expected_sync is not None:
                self._expected_sync = source.expected_sync

            # Create LSL stream in bridge
            self.bridge_dsp.create_stream(
                device_id=device_id,
                device_name=device_name,
                channels=["O1", "T3", "T4", "O2"],
                sample_rate=250,
                serial=f"TEST{i+1:03d}",
            )

            print(f"[TEST] Device {device_id}: {source._signal.description}", flush=True)

        self.bridge_dsp.start_dsp_thread()

    def run(self):
        """Main loop: inject synthetic samples."""
        self.setup_devices()
        print(f"[TEST] Starting injection at {self.args.rate} Hz", flush=True)

        dt = 1.0 / self.args.rate
        start_time = time.time()

        try:
            while self.running and (time.time() - start_time) < self.args.duration:
                t0 = time.time()

                for device_id, source in self.sources.items():
                    if self.loss_sim.should_drop():
                        continue

                    chunk = source.get_next_chunk()
                    if chunk is None:
                        continue

                    # Convert to dict format expected by bridge
                    # Handle variable channel counts (4 for normal, 2 for sync tests)
                    n_ch = chunk.shape[1] if chunk.ndim > 1 else 1
                    channel_names = ["O1", "T3", "T4", "O2"][:n_ch]
                    for sample in chunk:
                        samples_dict = {
                            ch: float(sample[i])
                            for i, ch in enumerate(channel_names)
                        }
                        self.bridge_dsp.push_sample(device_id, samples_dict)

                    self.devices[device_id].sample_count += len(chunk)

                # Throttle
                elapsed = time.time() - t0
                sleep_time = dt - elapsed
                if sleep_time > 0:
                    time.sleep(sleep_time)

        except KeyboardInterrupt:
            print("\n[TEST] Interrupted", flush=True)

        self.shutdown()

    def shutdown(self):
        """Stop and print validation report."""
        self.running = False
        self.bridge_dsp.stop_dsp_thread()

        print("\n" + "=" * 60, flush=True)
        print("TEST VALIDATION REPORT", flush=True)
        print("=" * 60, flush=True)

        # Packet loss stats
        loss_stats = self.loss_sim.get_stats()
        print(f"\nPacket Loss Simulation:", flush=True)
        print(f"  Mode: {loss_stats['mode']}, Rate: {loss_stats['rate']}", flush=True)
        print(f"  Total: {loss_stats['total_packets']}, Lost: {loss_stats['lost_packets']}", flush=True)
        print(f"  Loss %: {loss_stats['loss_percent']:.1f}%", flush=True)

        # Device states
        print(f"\nDevice States:", flush=True)
        for device_id, state in self.devices.items():
            info = state.get_info()
            print(f"  {device_id}: {info['state']}, "
                  f"samples={info['sample_count']}, "
                  f"Z={info['impedance']/1000:.0f}kOhm", flush=True)

        # Expected vs actual (we'd need to capture actual OSC output)
        print(f"\nExpected Band Powers:", flush=True)
        for device_id, powers in self._expected_powers.items():
            print(f"  {device_id}: {powers}", flush=True)

        if self._expected_sync is not None:
            print(f"\nExpected Sync: {self._expected_sync}", flush=True)

        print("\n" + "=" * 60, flush=True)


# ── CLI ────────────────────────────────────────────────────────────────────

def main():
    parser = argparse.ArgumentParser(description="Test Bridge for EEG Pipeline")
    parser.add_argument("--signal", default="sine_alpha",
                        choices=[s.name.lower() for s in SignalType],
                        help="Test signal type")
    parser.add_argument("--devices", type=int, default=1,
                        help="Number of simulated devices")
    parser.add_argument("--duration", type=float, default=30.0,
                        help="Test duration in seconds")
    parser.add_argument("--osc-host", default="127.0.0.1")
    parser.add_argument("--osc-port", type=int, default=7002)
    parser.add_argument("--bands", default="theta,alpha,beta,gamma")
    parser.add_argument("--window", type=float, default=4.0)
    parser.add_argument("--ema", type=float, default=0.3)
    parser.add_argument("--rate", type=float, default=250.0,
                        help="Sample injection rate (Hz)")

    # Packet loss simulation
    parser.add_argument("--packet-loss-mode", default="none",
                        choices=["none", "random", "burst", "periodic"])
    parser.add_argument("--packet-loss-rate", type=float, default=0.0)
    parser.add_argument("--burst-size", type=int, default=5)
    parser.add_argument("--disconnect-at", type=float, default=None,
                        help="Scheduled disconnect at N seconds")

    args = parser.parse_args()

    bridge = TestBridge(args)
    bridge.run()


if __name__ == "__main__":
    main()
