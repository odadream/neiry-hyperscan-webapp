"""Digital filters for EEG preprocessing."""
import numpy as np
from scipy import signal
from typing import Tuple


class EEGFilter:
    """Notch + bandpass filter for EEG channels."""
    
    def __init__(
        self,
        fs: float = 250.0,
        notch_freq: float = 50.0,
        notch_q: float = 30.0,
        bandpass_low: float = 1.0,
        bandpass_high: float = 45.0,
        bandpass_order: int = 4,
    ):
        self.fs = fs
        
        # Notch filter (remove powerline interference)
        self._notch_b, self._notch_a = signal.iirnotch(
            w0=notch_freq, Q=notch_q, fs=fs
        )
        
        # Bandpass filter (EEG relevant frequencies)
        self._bp_b, self._bp_a = signal.butter(
            N=bandpass_order,
            Wn=[bandpass_low, bandpass_high],
            btype='band',
            fs=fs,
        )
        
        # State for streaming (zero initial conditions)
        self._notch_zi = None
        self._bp_zi = None
        self._channels = 0
    
    def reset(self, n_channels: int):
        """Reset filter state for given number of channels."""
        self._channels = n_channels
        # scipy.signal.lfilter_zi returns shape compatible with sos or ba
        self._notch_zi = signal.lfilter_zi(self._notch_b, self._notch_a)
        self._notch_zi = np.tile(self._notch_zi, (n_channels, 1)).T  # shape: (order, channels)
        
        self._bp_zi = signal.lfilter_zi(self._bp_b, self._bp_a)
        self._bp_zi = np.tile(self._bp_zi, (n_channels, 1)).T
    
    def process(self, samples: np.ndarray) -> np.ndarray:
        """
        Process a chunk of samples.
        
        Args:
            samples: shape (n_samples, n_channels) or (n_channels,)
        
        Returns:
            Filtered samples, same shape.
        """
        if samples.ndim == 1:
            samples = samples.reshape(-1, 1)
        
        n_channels = samples.shape[1]
        if n_channels != self._channels:
            self.reset(n_channels)
        
        # Notch filter
        notch_out, self._notch_zi = signal.lfilter(
            self._notch_b, self._notch_a, samples, axis=0, zi=self._notch_zi
        )
        
        # Bandpass filter
        bp_out, self._bp_zi = signal.lfilter(
            self._bp_b, self._bp_a, notch_out, axis=0, zi=self._bp_zi
        )
        
        return bp_out
    
    def apply_bipolar(self, samples: np.ndarray, pairs: dict) -> np.ndarray:
        """
        Compute bipolar derivations from monopolar channels.
        
        Args:
            samples: shape (n_samples, n_channels), columns ordered as ['O1','T3','T4','O2']
            pairs: dict like {'O1-T3': ('O1','T3'), ...}
        
        Returns:
            Bipolar samples, shape (n_samples, len(pairs))
        """
        channel_names = ['O1', 'T3', 'T4', 'O2']
        ch_idx = {name: i for i, name in enumerate(channel_names)}
        
        bipolar = np.zeros((samples.shape[0], len(pairs)))
        for i, (name, (ch1, ch2)) in enumerate(pairs.items()):
            if ch1 in ch_idx and ch2 in ch_idx:
                bipolar[:, i] = samples[:, ch_idx[ch1]] - samples[:, ch_idx[ch2]]
        
        return bipolar
