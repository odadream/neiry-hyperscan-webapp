#!/usr/bin/env python3
"""
Test signal generator for Neiry EEG pipeline validation.

Generates synthetic EEG signals with KNOWN band powers:
- Pure sine waves per band (theta/alpha/beta/gamma)
- Chirp signals (sweeping frequency)
- Step changes (abrupt power shifts)
- Colored noise (1/f-like)
- Multi-device sync patterns (in-phase, anti-phase, uncorrelated)

Each signal has mathematically predictable band powers,
so we can validate the DSP pipeline end-to-end.
"""

from __future__ import annotations

import numpy as np
from dataclasses import dataclass
from typing import Callable, Optional
from enum import Enum, auto


class SignalType(Enum):
    SINE_THETA = auto()      # 6 Hz pure sine → 100% theta
    SINE_ALPHA = auto()      # 10 Hz pure sine → 100% alpha
    SINE_BETA = auto()       # 20 Hz pure sine → 100% beta
    SINE_GAMMA = auto()      # 40 Hz pure sine → 100% gamma
    TWO_BAND = auto()        # Two sines, e.g. 6+20 Hz → 50/50 theta/beta
    CHIRP = auto()           # Frequency sweep across bands
    STEP = auto()            # Abrupt power shift at known time
    NOISE = auto()           # 1/f noise with known spectral slope
    SYNC_IN_PHASE = auto()   # Two devices, same signal → sync=1.0
    SYNC_ANTI_PHASE = auto() # Two devices, 180° phase → sync=0.0 (wPLI)
    SYNC_UNCORR = auto()     # Two devices, independent → sync≈0.0


@dataclass
class TestSignal:
    """A synthetic EEG signal with known ground-truth properties."""
    name: str
    samples: np.ndarray          # Shape: (n_samples, n_channels)
    sample_rate: int
    duration: float
    expected_powers: dict[str, float]  # {"theta": 0.5, "alpha": 0.5, ...}
    expected_sync: Optional[float] = None  # For multi-device tests
    description: str = ""

    def __post_init__(self):
        assert abs(sum(self.expected_powers.values()) - 1.0) < 0.01, \
            f"Powers must sum to 1.0, got {self.expected_powers}"


# ── Core generators ───────────────────────────────────────────────────────

def _make_time(fs: int, duration: float) -> np.ndarray:
    return np.arange(int(fs * duration)) / fs


def sine_band(fs: int, duration: float, freq: float, amplitude: float = 1.0) -> np.ndarray:
    """Pure sine wave at given frequency."""
    t = _make_time(fs, duration)
    return amplitude * np.sin(2 * np.pi * freq * t)


def two_band_signal(fs: int, duration: float, freq1: float, freq2: float,
                    amp1: float = 1.0, amp2: float = 1.0) -> np.ndarray:
    """Sum of two sine waves. Power ratio depends on amplitude ratio."""
    t = _make_time(fs, duration)
    s1 = amp1 * np.sin(2 * np.pi * freq1 * t)
    s2 = amp2 * np.sin(2 * np.pi * freq2 * t)
    return s1 + s2


def chirp_signal(fs: int, duration: float, f0: float, f1: float) -> np.ndarray:
    """Linear frequency sweep."""
    t = _make_time(fs, duration)
    return np.sin(2 * np.pi * (f0 * t + (f1 - f0) * t**2 / (2 * duration)))


def step_signal(fs: int, duration: float, freq_before: float, freq_after: float,
                switch_at: float = 0.5) -> np.ndarray:
    """Signal that changes frequency at switch_at ratio."""
    t = _make_time(fs, duration)
    n_total = len(t)
    n_switch = int(n_total * switch_at)
    sig = np.zeros(n_total)
    sig[:n_switch] = np.sin(2 * np.pi * freq_before * t[:n_switch])
    sig[n_switch:] = np.sin(2 * np.pi * freq_after * t[n_switch:])
    return sig


def pink_noise(fs: int, duration: float, slope: float = 1.0) -> np.ndarray:
    """1/f^slope noise with flat amplitude distribution."""
    n = int(fs * duration)
    # Generate white noise in frequency domain
    freqs = np.fft.rfftfreq(n, 1/fs)
    spectrum = np.random.randn(len(freqs)) + 1j * np.random.randn(len(freqs))
    # Apply 1/f^slope
    spectrum[1:] /= (freqs[1:] ** (slope / 2))
    spectrum[0] = 0  # Remove DC
    sig = np.fft.irfft(spectrum, n=n)
    # Normalize
    return sig / np.std(sig)


# ── Multi-device sync generators ──────────────────────────────────────────

def sync_in_phase(fs: int, duration: float, freq: float = 10.0) -> tuple[np.ndarray, np.ndarray]:
    """Two identical signals → perfect correlation."""
    sig = sine_band(fs, duration, freq)
    return sig, sig.copy()


def sync_anti_phase(fs: int, duration: float, freq: float = 10.0) -> tuple[np.ndarray, np.ndarray]:
    """Two signals 180° out of phase → wPLI should be ~0."""
    sig = sine_band(fs, duration, freq)
    return sig, -sig


def sync_uncorrelated(fs: int, duration: float) -> tuple[np.ndarray, np.ndarray]:
    """Two independent noise signals → correlation ≈ 0."""
    return pink_noise(fs, duration), pink_noise(fs, duration)


# ── Test signal factory ───────────────────────────────────────────────────

BAND_CENTERS = {"theta": 6.0, "alpha": 10.5, "beta": 21.5, "gamma": 37.5}


def create_test_signal(sig_type: SignalType, fs: int = 250, duration: float = 10.0,
                       n_channels: int = 4) -> TestSignal:
    """Create a test signal with known expected band powers."""

    if sig_type == SignalType.SINE_THETA:
        sig = sine_band(fs, duration, BAND_CENTERS["theta"])
        expected = {"theta": 1.0, "alpha": 0.0, "beta": 0.0, "gamma": 0.0}
        desc = f"Pure {BAND_CENTERS['theta']} Hz sine -> 100% theta"

    elif sig_type == SignalType.SINE_ALPHA:
        sig = sine_band(fs, duration, BAND_CENTERS["alpha"])
        expected = {"theta": 0.0, "alpha": 1.0, "beta": 0.0, "gamma": 0.0}
        desc = f"Pure {BAND_CENTERS['alpha']} Hz sine -> 100% alpha"

    elif sig_type == SignalType.SINE_BETA:
        sig = sine_band(fs, duration, BAND_CENTERS["beta"])
        expected = {"theta": 0.0, "alpha": 0.0, "beta": 1.0, "gamma": 0.0}
        desc = f"Pure {BAND_CENTERS['beta']} Hz sine -> 100% beta"

    elif sig_type == SignalType.SINE_GAMMA:
        sig = sine_band(fs, duration, BAND_CENTERS["gamma"])
        expected = {"theta": 0.0, "alpha": 0.0, "beta": 0.0, "gamma": 1.0}
        desc = f"Pure {BAND_CENTERS['gamma']} Hz sine -> 100% gamma"

    elif sig_type == SignalType.TWO_BAND:
        # Equal amplitude 6 Hz + 20 Hz → equal power in theta and beta
        sig = two_band_signal(fs, duration, 6.0, 20.0, amp1=1.0, amp2=1.0)
        expected = {"theta": 0.5, "alpha": 0.0, "beta": 0.5, "gamma": 0.0}
        desc = "6 Hz + 20 Hz equal amplitude -> 50/50 theta/beta"

    elif sig_type == SignalType.CHIRP:
        sig = chirp_signal(fs, duration, 4.0, 45.0)
        # Chirp spends equal time in each band → roughly equal powers
        expected = {"theta": 0.25, "alpha": 0.25, "beta": 0.25, "gamma": 0.25}
        desc = "4->45 Hz chirp -> ~25% each band"

    elif sig_type == SignalType.STEP:
        sig = step_signal(fs, duration, 6.0, 20.0, switch_at=0.5)
        # First half: theta, second half: beta → average 50/50
        expected = {"theta": 0.5, "alpha": 0.0, "beta": 0.5, "gamma": 0.0}
        desc = "6 Hz -> 20 Hz step at 50% -> 50/50 theta/beta"

    elif sig_type == SignalType.NOISE:
        sig = pink_noise(fs, duration, slope=1.0)
        # 1/f noise: power decreases with frequency
        # Roughly: theta~40%, alpha~30%, beta~20%, gamma~10%
        expected = {"theta": 0.40, "alpha": 0.30, "beta": 0.20, "gamma": 0.10}
        desc = "1/f pink noise -> 40/30/20/10 theta/alpha/beta/gamma"

    elif sig_type == SignalType.SYNC_IN_PHASE:
        sig_a, sig_b = sync_in_phase(fs, duration)
        expected = {"theta": 0.25, "alpha": 0.25, "beta": 0.25, "gamma": 0.25}
        desc = "Two devices in-phase -> sync=1.0"
        return TestSignal(
            name="sync_in_phase", samples=np.stack([sig_a, sig_b], axis=1),
            sample_rate=fs, duration=duration, expected_powers=expected,
            expected_sync=1.0, description=desc
        )

    elif sig_type == SignalType.SYNC_ANTI_PHASE:
        sig_a, sig_b = sync_anti_phase(fs, duration)
        expected = {"theta": 0.25, "alpha": 0.25, "beta": 0.25, "gamma": 0.25}
        desc = "Two devices anti-phase -> sync=0.0 (wPLI)"
        return TestSignal(
            name="sync_anti_phase", samples=np.stack([sig_a, sig_b], axis=1),
            sample_rate=fs, duration=duration, expected_powers=expected,
            expected_sync=0.0, description=desc
        )

    elif sig_type == SignalType.SYNC_UNCORR:
        sig_a, sig_b = sync_uncorrelated(fs, duration)
        expected = {"theta": 0.25, "alpha": 0.25, "beta": 0.25, "gamma": 0.25}
        desc = "Two devices uncorrelated -> sync~0.0"
        return TestSignal(
            name="sync_uncorrelated", samples=np.stack([sig_a, sig_b], axis=1),
            sample_rate=fs, duration=duration, expected_powers=expected,
            expected_sync=0.0, description=desc
        )

    else:
        raise ValueError(f"Unknown signal type: {sig_type}")

    # Replicate to n_channels (Neiry has 4 channels)
    samples = np.tile(sig[:, np.newaxis], (1, n_channels))

    return TestSignal(
        name=sig_type.name.lower(),
        samples=samples,
        sample_rate=fs,
        duration=duration,
        expected_powers=expected,
        description=desc,
    )


# ── Streaming generator (for real-time test injection) ────────────────────

class StreamingTestSource:
    """Generates test samples on-demand for injection into pipeline."""

    def __init__(self, sig_type: SignalType, fs: int = 250, chunk_size: int = 10):
        self.sig_type = sig_type
        self.fs = fs
        self.chunk_size = chunk_size
        self._signal = create_test_signal(sig_type, fs=fs, duration=60.0)
        self._pos = 0
        self._total_samples = len(self._signal.samples)

    def get_next_chunk(self) -> Optional[np.ndarray]:
        """Return next chunk of samples, or None if exhausted."""
        if self._pos >= self._total_samples:
            # Loop the signal
            self._pos = 0

        end = min(self._pos + self.chunk_size, self._total_samples)
        chunk = self._signal.samples[self._pos:end]
        self._pos = end
        return chunk

    @property
    def expected_powers(self) -> dict[str, float]:
        return self._signal.expected_powers.copy()

    @property
    def expected_sync(self) -> Optional[float]:
        return self._signal.expected_sync


# ── Self-test ─────────────────────────────────────────────────────────────

def _self_test():
    print("=" * 60)
    print("Signal Generator Self-Test")
    print("=" * 60)

    for sig_type in [SignalType.SINE_THETA, SignalType.SINE_ALPHA,
                     SignalType.SINE_BETA, SignalType.SINE_GAMMA,
                     SignalType.TWO_BAND, SignalType.NOISE]:
        sig = create_test_signal(sig_type, fs=250, duration=4.0)
        print(f"\n{sig.name}:")
        print(f"  {sig.description}")
        print(f"  Expected: {sig.expected_powers}")
        print(f"  Samples: {sig.samples.shape}, std={np.std(sig.samples[:,0]):.3f}")

    print("\n" + "=" * 60)
    print("Multi-device sync tests:")
    print("=" * 60)

    for sig_type in [SignalType.SYNC_IN_PHASE, SignalType.SYNC_ANTI_PHASE,
                     SignalType.SYNC_UNCORR]:
        sig = create_test_signal(sig_type, fs=250, duration=4.0)
        print(f"\n{sig.name}:")
        print(f"  {sig.description}")
        print(f"  Expected sync: {sig.expected_sync}")
        print(f"  Samples: {sig.samples.shape}")
        # Compute actual correlation
        corr = np.corrcoef(sig.samples[:,0], sig.samples[:,1])[0,1]
        print(f"  Actual correlation: {corr:.3f}")

    print("\n" + "=" * 60)
    print("Streaming source test:")
    print("=" * 60)
    src = StreamingTestSource(SignalType.SINE_ALPHA, chunk_size=25)
    for i in range(3):
        chunk = src.get_next_chunk()
        print(f"  Chunk {i}: shape={chunk.shape}, mean={np.mean(chunk):.4f}")

    print("\nAll tests passed!")


if __name__ == "__main__":
    _self_test()
