"""Session recording: EEG CSV, bandpower JSONL, artifacts, etc."""
import os
import json
import gzip
import csv
from datetime import datetime
from pathlib import Path
from typing import Dict, List, Optional
import numpy as np


# Repository root, derived from this file: apps/dsp-engine/src/recorder.py
# parents[0]=src, [1]=dsp-engine, [2]=apps, [3]=repo root.
_REPO_ROOT = Path(__file__).resolve().parents[3]


def _resolve_output_dir(output_dir: str) -> Path:
    """Resolve recorder output directory.

    Resolution order:
      1. ``DSP_RECORDER_DIR`` env var (absolute or repo-relative);
      2. The provided ``output_dir`` if absolute;
      3. ``output_dir`` resolved against the repository root, so a config
         value like ``"var/data/sessions"`` lands in ``<repo>/var/data/sessions``
         regardless of the process current working directory.
    """
    env_override = os.environ.get("DSP_RECORDER_DIR", "").strip()
    if env_override:
        candidate = Path(env_override)
        return candidate if candidate.is_absolute() else (_REPO_ROOT / candidate)
    candidate = Path(output_dir)
    return candidate if candidate.is_absolute() else (_REPO_ROOT / candidate)


class SessionRecorder:
    """Record all DSP outputs to disk."""

    def __init__(self, output_dir: str = "var/data/sessions",
                 tag: str = "neiry_lab", compression: str = "gzip"):
        self.output_dir = _resolve_output_dir(output_dir)
        self.tag = tag
        self.compression = compression
        print(f"[Recorder] Output directory resolved to: {self.output_dir}")
        
        self.session_id: Optional[str] = None
        self.session_path: Optional[Path] = None
        self.eeg_writers: Dict[str, csv.writer] = {}
        self.eeg_files: Dict[str, object] = {}
        self.jsonl_files: Dict[str, object] = {}
        self.metadata: dict = {}
        self.is_recording = False
    
    def start(self, devices: List[dict], config: dict = None):
        """Start a new recording session."""
        if self.is_recording:
            self.stop()
        
        self.session_id = datetime.now().strftime(f"%Y-%m-%d_%H%M%S_{self.tag}")
        self.session_path = self.output_dir / self.session_id
        self.session_path.mkdir(parents=True, exist_ok=True)
        
        # Metadata
        self.metadata = {
            'session_id': self.session_id,
            'started_at': datetime.now().isoformat(),
            'devices': devices,
            'config': config or {},
        }
        
        with open(self.session_path / "metadata.json", 'w', encoding='utf-8') as f:
            json.dump(self.metadata, f, indent=2, ensure_ascii=False)
        
        # Open EEG CSV files
        for dev in devices:
            label = dev['label']
            serial = dev.get('serial', 'unknown')
            mac = dev.get('mac', 'unknown').replace(':', '')
            filename = f"eeg_{label}_{serial}_{mac}.csv"
            
            filepath = self.session_path / filename
            f = open(filepath, 'w', newline='', encoding='utf-8')
            self.eeg_files[label] = f
            writer = csv.writer(f)
            writer.writerow(['timestamp', 'O1', 'T3', 'T4', 'O2'])
            self.eeg_writers[label] = writer
        
        # Open JSONL files
        for name in ['bandpower', 'sync', 'quality', 'artifacts', 'impedance']:
            filepath = self.session_path / f"{name}.jsonl"
            self.jsonl_files[name] = open(filepath, 'w', encoding='utf-8')
        
        self.is_recording = True
        print(f"[Recorder] Session started: {self.session_path}")
    
    def write_eeg(self, label: str, timestamp: float, samples: np.ndarray):
        """Write EEG samples. samples shape: (n_samples, 4)"""
        if not self.is_recording or label not in self.eeg_writers:
            return
        writer = self.eeg_writers[label]
        for row in samples:
            writer.writerow([timestamp] + [f"{v:.4f}" for v in row])
    
    def write_bandpower(self, ts: float, label: str, serial: str, powers: dict):
        """Write bandpower entry."""
        if not self.is_recording:
            return
        entry = {
            'ts': ts,
            'device': label,
            'serial': serial,
            **powers,
        }
        self.jsonl_files['bandpower'].write(json.dumps(entry) + '\n')
    
    def write_sync(self, ts: float, group_id: str, matrix: dict):
        """Write sync matrix entry."""
        if not self.is_recording:
            return
        entry = {'ts': ts, 'group_id': group_id, 'matrix': matrix}
        self.jsonl_files['sync'].write(json.dumps(entry) + '\n')
    
    def write_quality(self, ts: float, label: str, channels: dict):
        """Write quality entry."""
        if not self.is_recording:
            return
        entry = {'ts': ts, 'device': label, 'channels': channels}
        self.jsonl_files['quality'].write(json.dumps(entry) + '\n')
    
    def write_artifacts(self, ts: float, label: str, events: list):
        """Write artifact events."""
        if not self.is_recording:
            return
        for ev in events:
            entry = {
                'ts': ts,
                'device': label,
                'type': ev.type,
                'channels': ev.channels,
                'duration_ms': int(ev.duration_samples * 1000 / 250),  # assuming 250Hz
            }
            self.jsonl_files['artifacts'].write(json.dumps(entry) + '\n')
    
    def write_impedance(self, ts: float, label: str, channels: dict):
        """Write impedance entry."""
        if not self.is_recording:
            return
        entry = {'ts': ts, 'device': label, 'channels': channels}
        self.jsonl_files['impedance'].write(json.dumps(entry) + '\n')
    
    def stop(self):
        """Stop recording and optionally compress."""
        if not self.is_recording:
            return
        
        # Close all files
        for f in self.eeg_files.values():
            f.close()
        for f in self.jsonl_files.values():
            f.close()
        
        self.eeg_files.clear()
        self.eeg_writers.clear()
        self.jsonl_files.clear()
        
        # Compress EEG CSVs
        if self.compression == 'gzip':
            for csv_file in self.session_path.glob("eeg_*.csv"):
                gz_file = csv_file.with_suffix(csv_file.suffix + '.gz')
                with open(csv_file, 'rb') as f_in:
                    with gzip.open(gz_file, 'wb') as f_out:
                        f_out.writelines(f_in)
                csv_file.unlink()  # remove original
                print(f"[Recorder] Compressed {csv_file.name}")
        
        # Update metadata
        self.metadata['stopped_at'] = datetime.now().isoformat()
        with open(self.session_path / "metadata.json", 'w', encoding='utf-8') as f:
            json.dump(self.metadata, f, indent=2, ensure_ascii=False)
        
        print(f"[Recorder] Session stopped: {self.session_path}")
        self.is_recording = False
    
    def get_session_path(self) -> Optional[str]:
        """Get current session path."""
        return str(self.session_path) if self.session_path else None
