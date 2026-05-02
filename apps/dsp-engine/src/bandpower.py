"""FFT-based bandpower computation with EMA smoothing."""
import numpy as np
from typing import Dict, Tuple


class BandPowerEngine:
    """Compute relative bandpower for theta/alpha/beta/gamma."""
    
    def __init__(
        self,
        fs: float = 250.0,
        window_sec: float = 4.0,
        overlap: float = 0.5,
        bands: Dict[str, Tuple[float, float]] = None,
        ema_alpha: float = 0.3,
    ):
        self.fs = fs
        self.window_samples = int(window_sec * fs)
        self.overlap = overlap
        self.ema_alpha = ema_alpha
        
        if bands is None:
            bands = {
                'theta': (4.0, 8.0),
                'alpha': (8.0, 13.0),
                'beta': (13.0, 30.0),
                'gamma': (30.0, 45.0),
            }
        self.bands = bands
        
        # Hann window for spectral estimation
        self._window = np.hanning(self.window_samples)
        
        # EMA state
        self._ema_values: Dict[str, float] = {b: 0.0 for b in bands}
        self._ema_initialized = False
    
    def compute(self, samples: np.ndarray) -> Dict[str, float]:
        """
        Compute bandpower from a window of samples.
        
        Args:
            samples: 1D array of samples for a single channel.
        
        Returns:
            Dict of band_name -> relative power (0..1).
        """
        if len(samples) < self.window_samples:
            # Pad with zeros if not enough samples
            samples = np.pad(samples, (0, self.window_samples - len(samples)), mode='constant')
        else:
            samples = samples[-self.window_samples:]
        
        # Detrend
        samples = samples - np.mean(samples)
        
        # FFT
        fft_vals = np.fft.rfft(samples * self._window)
        psd = np.abs(fft_vals) ** 2
        freqs = np.fft.rfftfreq(self.window_samples, 1.0 / self.fs)
        
        # Total power in 1-45 Hz
        total_mask = (freqs >= 1.0) & (freqs <= 45.0)
        total_power = np.sum(psd[total_mask])
        
        if total_power < 1e-12:
            # Avoid division by zero — return previous EMA or zeros
            return self._ema_values.copy()
        
        result = {}
        for band_name, (low, high) in self.bands.items():
            mask = (freqs >= low) & (freqs < high)
            power = np.sum(psd[mask])
            rel_power = power / total_power
            
            # EMA smoothing
            if self._ema_initialized:
                self._ema_values[band_name] = (
                    self.ema_alpha * rel_power +
                    (1 - self.ema_alpha) * self._ema_values[band_name]
                )
            else:
                self._ema_values[band_name] = rel_power
            
            result[band_name] = self._ema_values[band_name]
        
        self._ema_initialized = True
        return result
    
    def compute_all_channels(
        self, samples: np.ndarray, channel_names: list = None
    ) -> Dict[str, Dict[str, float]]:
        """
        Compute bandpower for all channels.
        
        Args:
            samples: shape (n_samples, n_channels)
            channel_names: list of channel names, default ['O1','T3','T4','O2']
        
        Returns:
            Dict of channel_name -> {band: power}
        """
        if channel_names is None:
            channel_names = ['O1', 'T3', 'T4', 'O2']
        
        result = {}
        result = {}
        for i, name in enumerate(channel_names):
            if i < samples.shape[1]:
                result[name] = self.compute(samples[:, i])
        return result
