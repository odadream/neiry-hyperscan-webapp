"""Artifact detection: blink, jaw clench, saturation."""
import numpy as np
from collections import deque
from typing import Dict, List, Optional, Literal
from dataclasses import dataclass


@dataclass
class ArtifactEvent:
    type: Literal['blink', 'jaw_clench', 'saturation', 'baseline_drift']
    channels: List[str]
    start_sample: int
    duration_samples: int
    amplitude: float


class BlinkDetector:
    """Detect eye blink artifacts on frontal channels (O1, O2)."""
    
    def __init__(self, channels: List[str] = None, fs: float = 250.0, 
                 threshold_std: float = 3.0, min_duration_ms: float = 100,
                 max_duration_ms: float = 300):
        if channels is None:
            channels = ['O1', 'O2']
        self.channels = channels
        self.fs = fs
        self.threshold_std = threshold_std
        self.min_samples = int(min_duration_ms * fs / 1000)
        self.max_samples = int(max_duration_ms * fs / 1000)
        
        # Running statistics for adaptive threshold
        self._mean: Dict[str, float] = {ch: 0.0 for ch in channels}
        self._std: Dict[str, float] = {ch: 1.0 for ch in channels}
        self._alpha = 0.01  # EMA for stats
    
    def detect(self, samples: np.ndarray, channel_names: List[str]) -> List[ArtifactEvent]:
        """
        Detect blinks in a chunk.
        
        Args:
            samples: shape (n_samples, n_channels)
            channel_names: list mapping column index to channel name
        
        Returns:
            List of detected blink events.
        """
        events = []
        ch_map = {name: i for i, name in enumerate(channel_names)}
        
        for ch in self.channels:
            if ch not in ch_map:
                continue
            idx = ch_map[ch]
            signal = samples[:, idx]
            
            # Update running stats
            self._mean[ch] = (1 - self._alpha) * self._mean[ch] + self._alpha * np.mean(signal)
            self._std[ch] = (1 - self._alpha) * self._std[ch] + self._alpha * np.std(signal)
            
            # Detect peaks exceeding threshold
            threshold = self._mean[ch] + self.threshold_std * self._std[ch]
            above = np.abs(signal) > threshold
            
            # Find contiguous regions
            if not np.any(above):
                continue
            
            changes = np.diff(above.astype(int))
            starts = np.where(changes == 1)[0] + 1
            ends = np.where(changes == -1)[0] + 1
            
            if above[0]:
                starts = np.insert(starts, 0, 0)
            if above[-1]:
                ends = np.append(ends, len(above))
            
            for start, end in zip(starts, ends):
                duration = end - start
                if self.min_samples <= duration <= self.max_samples:
                    amplitude = np.max(np.abs(signal[start:end]))
                    events.append(ArtifactEvent(
                        type='blink',
                        channels=[ch],
                        start_sample=start,
                        duration_samples=duration,
                        amplitude=amplitude,
                    ))
        
        return events


class JawClenchDetector:
    """Detect jaw clench artifacts via high-frequency energy."""
    
    def __init__(self, fs: float = 250.0, hf_band: tuple = (50, 100),
                 threshold_factor: float = 2.0, min_duration_ms: float = 200):
        self.fs = fs
        self.hf_low, self.hf_high = hf_band
        self.threshold_factor = threshold_factor
        self.min_samples = int(min_duration_ms * fs / 1000)
        
        # Running baseline for HF energy
        self._baseline_energy = 1.0
        self._alpha = 0.02
    
    def __init__(self, fs: float = 250.0, hf_band: tuple = (50, 100),
                 threshold_factor: float = 2.0, min_duration_ms: float = 200):
        self.fs = fs
        self.hf_low, self.hf_high = hf_band
        self.threshold_factor = threshold_factor
        self.min_samples = int(min_duration_ms * fs / 1000)
        
        # Running baseline for HF energy
        self._baseline_energy = 1.0
        self._alpha = 0.02
        
        # Create SOS filter and state
        from scipy import signal as sp_signal
        self._sos = sp_signal.butter(4, [self.hf_low, min(self.hf_high, self.fs/2 - 1)], 
                                     btype='band', fs=self.fs, output='sos')
        self._zi = None
        self._n_channels = 0
    
    def _reset_state(self, n_channels: int):
        """Reset filter state for given number of channels."""
        from scipy import signal as sp_signal
        self._n_channels = n_channels
        zi = sp_signal.sosfilt_zi(self._sos)
        self._zi = np.tile(zi[:, :, np.newaxis], (1, 1, n_channels))
    
    def detect(self, samples: np.ndarray, channel_names: List[str]) -> List[ArtifactEvent]:
        """Detect jaw clenches."""
        from scipy import signal as sp_signal
        
        n_channels = samples.shape[1]
        if n_channels != self._n_channels or self._zi is None:
            self._reset_state(n_channels)
        
        # Bandpass HF using streaming sosfilt
        hf, self._zi = sp_signal.sosfilt(self._sos, samples, axis=0, zi=self._zi)
        
        hf_energy = np.zeros(samples.shape[0])
        for i in range(n_channels):
            hf_energy += hf[:, i] ** 2
        
        hf_energy /= n_channels  # average across channels
        
        # Update baseline
        self._baseline_energy = (1 - self._alpha) * self._baseline_energy + self._alpha * np.mean(hf_energy)
        
        # Detect regions above threshold
        threshold = self.threshold_factor * self._baseline_energy
        above = hf_energy > threshold
        
        events = []
        if not np.any(above):
            return events
        
        changes = np.diff(above.astype(int))
        starts = np.where(changes == 1)[0] + 1
        ends = np.where(changes == -1)[0] + 1
        
        if above[0]:
            starts = np.insert(starts, 0, 0)
        if above[-1]:
            ends = np.append(ends, len(above))
        
        for start, end in zip(starts, ends):
            duration = end - start
            if duration >= self.min_samples:
                amplitude = np.max(hf_energy[start:end])
                events.append(ArtifactEvent(
                    type='jaw_clench',
                    channels=channel_names,
                    start_sample=start,
                    duration_samples=duration,
                    amplitude=amplitude,
                ))
        
        return events


class ArtifactDetector:
    """Combined artifact detector."""
    
    def __init__(self, fs: float = 250.0):
        self.blink = BlinkDetector(fs=fs)
        self.jaw = JawClenchDetector(fs=fs)
    
    def detect_all(self, samples: np.ndarray, channel_names: List[str]) -> List[ArtifactEvent]:
        """Run all detectors."""
        events = []
        events.extend(self.blink.detect(samples, channel_names))
        events.extend(self.jaw.detect(samples, channel_names))
        return events
