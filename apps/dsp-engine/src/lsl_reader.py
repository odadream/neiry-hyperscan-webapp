"""LSL multi-inlet reader with auto-discovery."""
import time
import threading
from typing import Dict, List, Optional, Callable
import numpy as np
from pylsl import StreamInlet, resolve_byprop, resolve_streams, proc_clocksync, proc_dejitter


class LSLDeviceReader:
    """Reader for a single LSL stream."""
    
    def __init__(self, stream_name: str, label: str, expected_channels: int = 4):
        self.stream_name = stream_name
        self.label = label
        self.expected_channels = expected_channels
        
        self.inlet: Optional[StreamInlet] = None
        self.connected = False
        self.sample_rate = 250.0
        self._callback: Optional[Callable] = None
        self._thread: Optional[threading.Thread] = None
        self._stop_event = threading.Event()
        self.samples_received = 0
    
    def connect(self, timeout: float = 10.0) -> bool:
        """Resolve and connect to LSL stream.
        
        On Windows, resolve_byprop is unreliable across process boundaries.
        We use resolve_streams() and filter locally.
        """
        print(f"[LSL] Resolving stream '{self.stream_name}' for device {self.label}...")
        streams = resolve_streams(timeout)
        streams = [s for s in streams if s.type() == 'EEG' and self.stream_name in s.name()]
        
        if not streams:
            print(f"[LSL] Stream '{self.stream_name}' not found for {self.label}")
            return False
        
        self.inlet = StreamInlet(streams[0], 
                                 processing_flags=proc_clocksync | proc_dejitter)
        info = self.inlet.info()
        self.sample_rate = info.nominal_srate()
        print(f"[LSL] Connected to {self.stream_name} @ {self.sample_rate}Hz, "
              f"channels={info.channel_count()}")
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
    
    def add_device(self, label: str, stream_name: str):
        """Add a device to monitor."""
        reader = LSLDeviceReader(stream_name, label)
        reader.set_callback(self._on_samples)
        self.readers[label] = reader
    
    def set_callback(self, callback: Callable):
        """Set global callback: callback(label, timestamp, samples)."""
        self._global_callback = callback
    
    def _on_samples(self, label: str, timestamp: float, samples: np.ndarray):
        if self._global_callback:
            self._global_callback(label, timestamp, samples)
    
    def connect_all(self, timeout: float = 10.0) -> Dict[str, bool]:
        """Connect to all streams sequentially. Returns {label: success}.
        
        Sequential resolve avoids LSL multicast conflicts on Windows.
        """
        results = {}
        for label, reader in self.readers.items():
            results[label] = reader.connect(timeout=timeout)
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
            }
            for label, r in self.readers.items()
        }
