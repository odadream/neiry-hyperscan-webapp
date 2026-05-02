"""Signal quality tracking: good / fair / bad per channel."""
import numpy as np
from collections import deque
from typing import Dict, Literal

QualityLevel = Literal['good', 'fair', 'bad']


class SignalQualityTracker:
    """Track signal quality over a sliding window."""
    
    def __init__(self, window_sec: float = 2.0, fs: float = 250.0):
        self.window_samples = int(window_sec * fs)
        self.fs = fs
        self.buffers: Dict[str, deque] = {}
    
    def reset(self, channels: list):
        """Initialize buffers for given channels."""
        self.buffers = {ch: deque(maxlen=self.window_samples) for ch in channels}
    
    def add_samples(self, channel: str, samples: np.ndarray):
        """Add new samples to a channel buffer."""
        if channel not in self.buffers:
            self.buffers[channel] = deque(maxlen=self.window_samples)
        for s in samples:
            self.buffers[channel].append(s)
    
    def score(self, channel: str) -> QualityLevel:
        """Score a single channel: good | fair | bad."""
        buf = self.buffers.get(channel)
        if buf is None or len(buf) < self.window_samples // 2:
            return 'fair'  # not enough data
        
        samples = np.array(buf)
        
        # 1. Saturation check: % samples at max int24 range
        # After scaling to µV, max is ~150000. But filtered data should be much smaller.
        saturated_pct = np.mean(np.abs(samples) > 140000)
        if saturated_pct > 0.05:
            return 'bad'
        
        # 2. Baseline drift: slope of linear fit
        t = np.arange(len(samples))
        slope = np.polyfit(t, samples, 1)[0]  # µV per sample
        slope_per_sec = slope * self.fs
        if abs(slope_per_sec) > 50:
            return 'bad'
        if abs(slope_per_sec) > 20:
            return 'fair'
        
        # 3. Amplitude range
        p2p = np.ptp(samples)
        if p2p < 5:
            return 'bad'      # flatline / disconnected
        if p2p > 300:
            return 'bad'      # massive artifact
        if p2p < 10:
            return 'fair'     # weak signal
        
        # 4. Variance check — too little variance = flatline
        if np.std(samples) < 1.0:
            return 'bad'
        
        return 'good'
    
    def score_all(self) -> Dict[str, QualityLevel]:
        """Score all channels."""
        return {ch: self.score(ch) for ch in self.buffers.keys()}
    
    def is_not_on_head(self, impedance: Dict[str, float] = None) -> bool:
        """
        Detect if device is not on head.
        
        Args:
            impedance: dict of channel -> impedance in kΩ. If all > threshold, likely not on head.
        
        Returns:
            True if device appears not to be on head.
        """
        if impedance is not None:
            if all(v > 500 for v in impedance.values()):
                return True
        
        # Also check via EEG: all channels flatline
        all_flat = all(
            np.ptp(np.array(buf)) < 5 if len(buf) > 10 else False
            for buf in self.buffers.values()
        )
        return all_flat
