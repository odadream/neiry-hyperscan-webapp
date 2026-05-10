"""DSP Engine configuration."""
from dataclasses import dataclass, field
from typing import List, Dict, Tuple
import json
import os


@dataclass
class DeviceConfig:
    """Configuration for a single headband."""
    label: str           # e.g. "4", "5"
    serial: str          # e.g. "822058"
    mac: str             # full MAC, e.g. "c0:33:3e:e4:e5:1c"
    lsl_stream_name: str = ""  # legacy: explicit LSL name; if empty, match by mac suffix

    @property
    def mac_suffix(self) -> str:
        """Last 2 bytes of MAC without colons, lower-case (e.g. 'e51c').

        Bridge publishes streams as ``Neiry-<moduleId>-<mac.slice(-5)>``
        (apps/esp32-bridge/src/index.ts), which yields 4 hex chars after
        stripping ':'. Mock generator uses ``Neiry-mock-<mac4>``.
        Matching by this suffix decouples DSP from which ESP module a
        particular headband currently runs on.
        """
        return self.mac.replace(':', '').lower()[-4:]


@dataclass
class FilterConfig:
    sample_rate: float = 250.0
    notch_freq: float = 50.0
    notch_q: float = 30.0
    bandpass_low: float = 1.0
    bandpass_high: float = 45.0
    bandpass_order: int = 4


@dataclass
class BandpowerConfig:
    window_sec: float = 4.0
    overlap: float = 0.5
    bands: Dict[str, Tuple[float, float]] = field(default_factory=lambda: {
        'theta': (4.0, 8.0),
        'alpha': (8.0, 13.0),
        'beta': (13.0, 30.0),
        'gamma': (30.0, 45.0),
    })
    ema_alpha: float = 0.3


@dataclass
class OSCConfig:
    td_host: str = "127.0.0.1"
    td_port: int = 7002
    gateway_host: str = "127.0.0.1"
    gateway_port: int = 7000
    device_id_mode: str = "label"  # 'label' | 'serial' | 'mac'
    # G0: bundle Gateway-channel at fixed rate; TD-channel stays per-message.
    # When False, Gateway also receives per-message (debug/legacy fallback).
    frame_rate_hz: float = 30.0
    bundle_mode: bool = True
    # G-B: send one `/neiry/compact/v1` JSON string per tick instead of many OSC messages.
    compact_gateway: bool = False


@dataclass
class RecorderConfig:
    enabled: bool = True
    auto_start_on_stream: bool = False
    output_dir: str = "var/data/sessions"
    compression: str = "gzip"  # 'gzip' | 'none'
    session_tag: str = "neiry_lab"


@dataclass
class SyncConfig:
    enabled: bool = True
    metrics: List[str] = field(default_factory=lambda: ["rhythm_match"])
    bands: List[str] = field(default_factory=lambda: ["theta", "alpha", "beta", "gamma"])
    window_sec: float = 4.0
    update_interval_sec: float = 2.0
    # rhythm_match: both thresholds are configurable (see planned-architecture note).
    dom_min_share: float = 0.40
    dom_min_edge: float = 0.6


@dataclass
class DSPConfig:
    devices: List[DeviceConfig] = field(default_factory=list)
    filters: FilterConfig = field(default_factory=FilterConfig)
    bandpower: BandpowerConfig = field(default_factory=BandpowerConfig)
    osc: OSCConfig = field(default_factory=OSCConfig)
    recorder: RecorderConfig = field(default_factory=RecorderConfig)
    sync: SyncConfig = field(default_factory=SyncConfig)
    
    # Artifact detection
    calibration_duration_sec: float = 30.0
    impedance_check_interval_sec: float = 10.0
    impedance_threshold_kohm: float = 500.0
    
    # Bipolar mode
    bipolar_derivations: Dict[str, Tuple[str, str]] = field(default_factory=lambda: {
        'O1-T3': ('O1', 'T3'),
        'O2-T4': ('O2', 'T4'),
        'O1-O2': ('O1', 'O2'),
        'T3-T4': ('T3', 'T4'),
    })


def load_config(path: str = None) -> DSPConfig:
    """Load config from JSON file or return defaults."""
    if path is None:
        path = os.environ.get("DSP_CONFIG", "apps/dsp-engine/config.json")
    
    if not os.path.exists(path):
        return DSPConfig()
    
    with open(path, 'r', encoding='utf-8') as f:
        data = json.load(f)
    
    # Simple manual mapping for now
    config = DSPConfig()
    if 'devices' in data:
        config.devices = [DeviceConfig(**d) for d in data['devices']]
    if 'filters' in data:
        config.filters = FilterConfig(**data['filters'])
    if 'bandpower' in data:
        config.bandpower = BandpowerConfig(**data['bandpower'])
    if 'osc' in data:
        config.osc = OSCConfig(**data['osc'])
    if 'recorder' in data:
        config.recorder = RecorderConfig(**data['recorder'])
    if 'sync' in data:
        config.sync = SyncConfig(**data['sync'])
    
    return config
