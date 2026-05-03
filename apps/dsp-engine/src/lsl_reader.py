"""LSL multi-inlet reader with auto-discovery."""
import time
import threading
from typing import Dict, List, Optional, Callable
import numpy as np
from pylsl import StreamInlet, resolve_byprop, resolve_streams, proc_clocksync, proc_dejitter


class LSLDeviceReader:
    """Reader for a single LSL stream.

    Streams are matched by **mac suffix** (last 4 hex chars, lower-case),
    not by full name. Bridge publishes ``Neiry-<moduleId>-<mac4>`` and the
    mock generator publishes ``Neiry-mock-<mac4>``; both belong to the same
    headband, so DSP should consume whichever is available.

    Backwards-compat: if ``mac_suffix`` is empty but ``stream_name`` is
    provided, fall back to substring match on full name (legacy path used
    by older configs).
    """

    def __init__(
        self,
        label: str,
        mac_suffix: str = "",
        stream_name: str = "",
        expected_channels: int = 4,
    ):
        self.label = label
        self.mac_suffix = mac_suffix.lower()
        self.stream_name = stream_name
        self.expected_channels = expected_channels

        self.inlet: Optional[StreamInlet] = None
        self.connected = False
        self.resolved_name: Optional[str] = None
        self.sample_rate = 250.0
        self._callback: Optional[Callable] = None
        self._thread: Optional[threading.Thread] = None
        self._stop_event = threading.Event()
        self.samples_received = 0

    def _matches(self, name: str) -> bool:
        """Decide whether an advertised LSL stream belongs to this device."""
        n = name.lower()
        if self.mac_suffix:
            return n.endswith(self.mac_suffix)
        if self.stream_name:
            return self.stream_name.lower() in n
        return False

    def connect(self, timeout: float = 10.0) -> bool:
        """Resolve and connect to LSL stream.

        On Windows, resolve_byprop is unreliable across process boundaries.
        We use resolve_streams() and filter locally.
        """
        target = self.mac_suffix or self.stream_name or "<unknown>"
        print(f"[LSL] Resolving stream for device {self.label} (match='{target}')...")
        streams = resolve_streams(timeout)
        return self.connect_from(streams)

    def connect_from(self, streams) -> bool:
        """Pick a matching stream from a pre-resolved list and bind an inlet."""
        target = self.mac_suffix or self.stream_name or "<unknown>"
        candidates = [s for s in streams if s.type() == 'EEG' and self._matches(s.name())]

        if not candidates:
            print(f"[LSL] No stream matching '{target}' for device {self.label}")
            return False

        self.inlet = StreamInlet(candidates[0],
                                 processing_flags=proc_clocksync | proc_dejitter)
        info = self.inlet.info()
        self.sample_rate = info.nominal_srate()
        self.resolved_name = info.name()
        print(f"[LSL] Connected to {self.resolved_name} @ {self.sample_rate}Hz, "
              f"channels={info.channel_count()} (device {self.label})")
        self.connected = True
        return True
    
    def set_callback(self, callback: Callable):
        """Set callback for received samples: callback(label, timestamp, samples)."""
        self._callback = callback
    
    def start(self):
        """Start reading thread."""
        if self._thread is not None and self._thread.is_alive():
            return
        self._stop_event.clear()
        self._thread = threading.Thread(target=self._read_loop, daemon=True)
        self._thread.start()
    
    def stop(self):
        """Stop reading thread."""
        self._stop_event.set()
        if self._thread:
            self._thread.join(timeout=2.0)
        self.connected = False
    
    def _read_loop(self):
        """Background read loop."""
        while not self._stop_event.is_set():
            if not self.connected or self.inlet is None:
                time.sleep(0.1)
                continue
            
            try:
                chunk, timestamps = self.inlet.pull_chunk(timeout=0.1, 
                                                            max_samples=1024)
                if chunk and timestamps:
                    samples = np.array(chunk)
                    self.samples_received += len(samples)
                    if self._callback:
                        self._callback(self.label, timestamps[-1], samples)
            except Exception as e:
                print(f"[LSL] Error reading {self.label}: {e}")
                time.sleep(0.5)


class LSLMultiReader:
    """Manage multiple LSL inlets."""
    
    def __init__(self):
        self.readers: Dict[str, LSLDeviceReader] = {}
        self._global_callback: Optional[Callable] = None
    
    def add_device(self, label: str, mac_suffix: str = "", stream_name: str = ""):
        """Add a device to monitor.

        Prefer ``mac_suffix`` (e.g. ``'e51c'``) — it matches both the bridge
        name template ``Neiry-<moduleId>-<mac4>`` and the mock generator
        template ``Neiry-mock-<mac4>``. ``stream_name`` is kept for legacy
        callers that still want substring-based matching.
        """
        reader = LSLDeviceReader(label=label, mac_suffix=mac_suffix, stream_name=stream_name)
        reader.set_callback(self._on_samples)
        self.readers[label] = reader
    
    def set_callback(self, callback: Callable):
        """Set global callback: callback(label, timestamp, samples)."""
        self._global_callback = callback
    
    def _on_samples(self, label: str, timestamp: float, samples: np.ndarray):
        if self._global_callback:
            self._global_callback(label, timestamp, samples)
    
    def connect_all(self, timeout: float = 10.0) -> Dict[str, bool]:
        """Connect to all streams. Returns {label: success}.

        Performs **one** ``resolve_streams(timeout)`` for the whole fleet —
        per-device resolves would multiply the wait when some streams are
        absent (e.g. 12 placeholder devices). Each reader then picks its
        match from the shared list by ``mac_suffix``.
        """
        print(f"[LSL] Resolving all EEG streams (timeout={timeout}s) ...")
        all_streams = resolve_streams(timeout)
        eeg_streams = [s for s in all_streams if s.type() == 'EEG']
        print(f"[LSL] Discovered {len(eeg_streams)} EEG stream(s); "
              f"matching {len(self.readers)} device(s) by MAC suffix.")
        results: Dict[str, bool] = {}
        for label, reader in self.readers.items():
            results[label] = reader.connect_from(eeg_streams)
        return results
    
    def start_all(self):
        """Start all readers."""
        for reader in self.readers.values():
            if reader.connected:
                reader.start()
    
    def stop_all(self):
        """Stop all readers."""
        for reader in self.readers.values():
            reader.stop()
    
    def get_stats(self) -> Dict[str, dict]:
        """Get connection stats for all readers."""
        return {
            label: {
                'connected': r.connected,
                'samples_received': r.samples_received,
                'sample_rate': r.sample_rate,
                'resolved_name': r.resolved_name,
                'mac_suffix': r.mac_suffix,
            }
            for label, r in self.readers.items()
        }
