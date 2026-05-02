"""Digital filters for EEG preprocessing."""
import numpy as np
from scipy import signal
from typing import Tuple


class EEGFilter:
    """Notch + bandpass filter for EEG channels using SOS (stable for streaming)."""
    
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
        self.bandpass_order = bandpass_order
        
        # Notch filter: iirnotch gives b,a — convert to sos for stability
        b_notch, a_notch = signal.iirnotch(w0=notch_freq, Q=notch_q, fs=fs)
        self._notch_sos = signal.tf2sos(b_notch, a_notch)
        
        # Bandpass filter as SOS (more stable than ba)
        self._bp_sos = signal.butter(
            N=bandpass_order,
            Wn=[bandpass_low, bandpass_high],
            btype='band',
            fs=fs,
            output='sos',
        )
        
        # State for streaming sosfilt
        self._notch_zi = None
        self._bp_zi = None
        self._channels = 0
        # Minimum samples needed: 2 * order for sosfilt safety margin
        self._min_samples = 2 * bandpass_order + 1
    
    def reset(self, n_channels: int):
        """Reset filter state for given number of channels."""
        self._channels = n_channels
        # sosfilt_zi returns shape (n_sections, 2)
        # Need to expand for n_channels
        notch_zi = signal.sosfilt_zi(self._notch_sos)
        self._notch_zi = np.tile(notch_zi[:, :, np.newaxis], (1, 1, n_channels))
        
        bp_zi = signal.sosfilt_zi(self._bp_sos)
        self._bp_zi = np.tile(bp_zi[:, :, np.newaxis], (1, 1, n_channels))
    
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
        
        # If chunk is too small for the filter, just return as-is
        if samples.shape[0] < self._min_samples:
            return samples
        
        # Notch filter
        notch_out, self._notch_zi = signal.sosfilt(
            self._notch_sos, samples, axis=0, zi=self._notch_zi
        )
        
        # Bandpass filter
        bp_out, self._bp_zi = signal.sosfilt(
            self._bp_sos, notch_out, axis=0, zi=self._bp_zi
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
