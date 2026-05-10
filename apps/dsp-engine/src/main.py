"""DSP Engine main entry point."""
import json
import os
import sys
import time
import signal
import threading
from typing import Dict, Optional
from dataclasses import asdict

import numpy as np

from config import DSPConfig, load_config
from lsl_reader import LSLMultiReader
from filters import EEGFilter
from bandpower import BandPowerEngine
from quality import SignalQualityTracker
from artifacts import ArtifactDetector
from osc_sender import OSCSender
from recorder import SessionRecorder
from control_server import DSPControlServer
from sync import SyncEngine


class DevicePipeline:
    """Full processing pipeline for one device."""
    
    def __init__(self, label: str, serial: str, mac: str, config: DSPConfig):
        self.label = label
        self.serial = serial
        self.mac = mac
        self.config = config
        
        # Processing modules
        self.filter = EEGFilter(
            fs=config.filters.sample_rate,
            notch_freq=config.filters.notch_freq,
            bandpass_low=config.filters.bandpass_low,
            bandpass_high=config.filters.bandpass_high,
        )
        self.bandpower = BandPowerEngine(
            fs=config.filters.sample_rate,
            window_sec=config.bandpower.window_sec,
            bands=config.bandpower.bands,
            ema_alpha=config.bandpower.ema_alpha,
        )
        self.quality = SignalQualityTracker(window_sec=2.0, fs=config.filters.sample_rate)
        self.artifacts = ArtifactDetector(fs=config.filters.sample_rate)
        
        # State
        self.buffer = np.zeros((0, 4))
        self.last_bandpower: Dict[str, float] = {}
        self.last_quality: Dict[str, str] = {}
        self.connected = False
        self.streaming = False
        self.calibration_mode = False
        self.calibration_start_time = None
        self.bipolar_mode = False
        
        # Sample counter
        self.samples_processed = 0
        self.last_update_time = time.time()
    
    def reset(self):
        """Reset all state."""
        self.filter.reset(4)
        self.quality.reset(['O1', 'T3', 'T4', 'O2'])
        self.buffer = np.zeros((0, 4))
        self.connected = True
    
    def process_chunk(self, timestamp: float, samples: np.ndarray):
        """Process a chunk of samples."""
        if samples.shape[1] != 4:
            # Try to transpose
            if samples.shape[0] == 4:
                samples = samples.T
            else:
                return
        
        self.streaming = True
        self.samples_processed += len(samples)
        
        # Filter
        filtered = self.filter.process(samples)
        
        # Bipolar mode
        if self.bipolar_mode:
            bipolar = self.filter.apply_bipolar(filtered, self.config.bipolar_derivations)
            # Use bipolar for bandpower
            active_samples = bipolar
            channel_names = list(self.config.bipolar_derivations.keys())
        else:
            active_samples = filtered
            channel_names = ['O1', 'T3', 'T4', 'O2']
        
        # Update quality
        for i, ch in enumerate(['O1', 'T3', 'T4', 'O2']):
            self.quality.add_samples(ch, filtered[:, i])
        self.last_quality = self.quality.score_all()
        
        # Detect artifacts
        artifact_events = self.artifacts.detect_all(filtered, ['O1', 'T3', 'T4', 'O2'])
        
        # Accumulate for bandpower
        self.buffer = np.vstack([self.buffer, active_samples]) if self.buffer.size else active_samples
        
        # Compute bandpower every ~1 second of data
        window_samples = int(self.config.bandpower.window_sec * self.config.filters.sample_rate)
        if len(self.buffer) >= window_samples:
            # Compute per-channel bandpower
            bp_per_channel = self.bandpower.compute_all_channels(
                self.buffer[-window_samples:], channel_names
            )
            
            # Average across channels for device-level bandpower
            self.last_bandpower = {}
            for band in self.config.bandpower.bands.keys():
                values = [bp_per_channel[ch].get(band, 0) for ch in channel_names]
                self.last_bandpower[band] = sum(values) / len(values) if values else 0
            
            # Trim buffer to overlap
            overlap_samples = int(window_samples * self.config.bandpower.overlap)
            self.buffer = self.buffer[-overlap_samples:]
        
        return filtered, artifact_events
    
    def start_calibration(self):
        """Start calibration mode."""
        self.calibration_mode = True
        self.calibration_start_time = time.time()
        print(f"[Device {self.label}] Calibration started...")
    
    def check_calibration(self) -> Optional[dict]:
        """Check if calibration is complete. Returns stats or None."""
        if not self.calibration_mode:
            return None
        
        elapsed = time.time() - self.calibration_start_time
        if elapsed >= self.config.calibration_duration_sec:
            self.calibration_mode = False
            # Compute stats from quality buffers
            stats = {}
            for ch in ['O1', 'T3', 'T4', 'O2']:
                buf = np.array(self.quality.buffers.get(ch, []))
                if len(buf) > 0:
                    stats[ch] = {
                        'mean': float(np.mean(buf)),
                        'std': float(np.std(buf)),
                        'min': float(np.min(buf)),
                        'max': float(np.max(buf)),
                    }
            print(f"[Device {self.label}] Calibration complete.")
            return stats
        return None


class DSPEngine:
    """Main DSP Engine orchestrating all devices."""
    
    def __init__(self, config: Optional[DSPConfig] = None):
        if config is None:
            config = load_config()
        self.config = config
        
        # LSL reader
        self.lsl = LSLMultiReader()
        
        # Device pipelines
        self.pipelines: Dict[str, DevicePipeline] = {}
        
        # Output
        self.osc = OSCSender(
            td_host=config.osc.td_host,
            td_port=config.osc.td_port,
            gateway_host=config.osc.gateway_host,
            gateway_port=config.osc.gateway_port,
            device_id_mode=config.osc.device_id_mode,
            bundle_mode=config.osc.bundle_mode,
            compact_gateway=config.osc.compact_gateway,
        )
        # G0: frame tick for Gateway-bound OSC bundles. Default 30 Hz.
        self.frame_interval_sec = 1.0 / max(1.0, float(config.osc.frame_rate_hz))
        
        # Recorder
        self.recorder = SessionRecorder(
            output_dir=config.recorder.output_dir,
            tag=config.recorder.session_tag,
            compression=config.recorder.compression,
        )
        
        # State
        self.running = False
        self._stop_event = threading.Event()
        self._update_thread: Optional[threading.Thread] = None
        
        # Impedance tracking
        self._last_impedance_check = 0
        self._prev_recording_active = False
        self._last_quality_v1_emit = 0.0

        # Neurosync (slow): rhythm_match edges from bandpower shares.
        self.sync = SyncEngine(config.sync)
        self._last_sync_osc_pairs: Optional[list] = None
        self._last_sync_recompute_at: Optional[float] = None
        self._last_sync_record_at: Optional[float] = None
        self._sync_pairs_emitted_total = 0

        # G-D D-3: optional informational filter for /api/session/start; the
        # recorder still opens CSVs for every registered pipeline.
        self.requested_recording_devices: Optional[list] = None

        # G-D D-3: HTTP control surface (Gateway proxies session/calibration/
        # bipolar commands here). Started in start() so binding happens after
        # the rest of the engine is initialised.
        control_port = int(os.environ.get("DSP_CONTROL_PORT", "8082"))
        self.control_server: Optional[DSPControlServer] = None
        self._control_port = control_port

    def _ensure_control_server_started(self) -> None:
        """Bind HTTP control before LSL resolves (headless audit / Gateway proxy)."""
        if self.control_server is not None:
            return
        skip_control = os.environ.get("DSP_SKIP_CONTROL_SERVER", "").strip().lower()
        if skip_control in ("1", "true", "yes", "on"):
            return
        self.control_server = DSPControlServer(self, port=self._control_port)
        self.control_server.start()
    
    def init_devices(self):
        """Initialize device pipelines from config.

        Each device is matched on the LSL side by its 4-char MAC suffix
        (``DeviceConfig.mac_suffix``); placeholder MACs ``00:00:00:00:00:0N``
        in config.json still get unique suffixes (``000n``) so the 12-device
        mock generator can target them.
        """
        for dev in self.config.devices:
            self.lsl.add_device(
                label=dev.label,
                mac_suffix=dev.mac_suffix,
                stream_name=dev.lsl_stream_name,
            )
            self.pipelines[dev.label] = DevicePipeline(
                label=dev.label,
                serial=dev.serial,
                mac=dev.mac,
                config=self.config,
            )
            print(
                f"[Engine] Registered device {dev.label} "
                f"(MAC: {dev.mac}, suffix: {dev.mac_suffix})"
            )
    
    def connect(self, timeout: float = 10.0) -> Dict[str, bool]:
        """Connect to all LSL streams."""
        results = self.lsl.connect_all(timeout=timeout)
        for label, success in results.items():
            if success and label in self.pipelines:
                self.pipelines[label].reset()
        return results
    
    def start_recording(self):
        """Start session recording."""
        devices = [
            {'label': p.label, 'serial': p.serial, 'mac': p.mac}
            for p in self.pipelines.values()
        ]
        self.recorder.start(devices, asdict(self.config))
        self._prev_recording_active = True
        self._emit_session_status_v1()

    def stop_recording(self):
        """Stop session recording."""
        self.recorder.stop()
        self._prev_recording_active = False
        self._emit_session_status_v1()

    def resolve_pipeline_label(self, device_id: str) -> Optional[str]:
        """Map dashboard MAC or pipeline label to internal pipeline key (label)."""
        if device_id in self.pipelines:
            return device_id
        needle = device_id.replace(":", "").lower()
        for label, p in self.pipelines.items():
            if p.mac.replace(":", "").lower() == needle:
                return label
        return None

    def notify_calibration_started(self, device_id: str) -> None:
        """HTTP control_server hook — emit running calibration on Gateway OSC."""
        label = self.resolve_pipeline_label(device_id)
        if label is not None:
            self._emit_calibration_v1(label, "running", 0.0, None, None)

    def _make_gateway_device_id(self, pipeline: DevicePipeline) -> str:
        return self.osc._make_device_id(pipeline.label, pipeline.serial, pipeline.mac)

    def _emit_session_status_v1(self) -> None:
        rec = self.recorder
        payload = {
            "sessionId": rec.session_id,
            "recording": rec.is_recording,
            "startedAt": None,
            "path": rec.get_session_path(),
            "devices": [p.mac.lower() for p in self.pipelines.values()],
            "ts": int(time.time() * 1000),
        }
        try:
            self.osc.send_json_to_gateway("/neiry/session.v1", payload)
        except Exception as exc:
            print(f"[Engine] session.v1 emit failed: {exc}")

    def _emit_calibration_v1(
        self,
        label: str,
        state: str,
        progress: float,
        baseline: Optional[dict],
        message: Optional[str],
    ) -> None:
        pipeline = self.pipelines.get(label)
        mac = pipeline.mac.lower() if pipeline else label
        payload: Dict[str, object] = {
            "deviceId": mac,
            "state": state,
            "progress": float(progress),
            "ts": int(time.time() * 1000),
        }
        if baseline is not None:
            flat: Dict[str, float] = {}
            for ch, stats in baseline.items():
                if isinstance(stats, dict) and "mean" in stats:
                    flat[ch] = float(stats["mean"])
            payload["baseline"] = flat
        if message:
            payload["message"] = message
        addr = f"/neiry/calibration/{label}.v1"
        try:
            self.osc.send_json_to_gateway(addr, payload)
        except Exception as exc:
            print(f"[Engine] calibration.v1 emit failed: {exc}")
    
    def start(self):
        """Start the engine."""
        self.running = True
        self._stop_event.clear()
        
        # Set LSL callback
        self.lsl.set_callback(self._on_samples)
        self.lsl.start_all()
        
        # Start update thread (periodic OSC output)
        self._update_thread = threading.Thread(target=self._update_loop, daemon=True)
        self._update_thread.start()
        
        # G-D D-3: HTTP control surface for Gateway-proxied commands.
        self._ensure_control_server_started()

        print("[Engine] DSP Engine started.")
    
    def stop(self):
        """Stop the engine."""
        self.running = False
        self._stop_event.set()
        self.lsl.stop_all()
        if self._update_thread:
            self._update_thread.join(timeout=3.0)
        if self.control_server is not None:
            self.control_server.stop()
            self.control_server = None
        self.recorder.stop()
        print("[Engine] DSP Engine stopped.")
    
    def _on_samples(self, label: str, timestamp: float, samples: np.ndarray):
        """Handle incoming samples from LSL."""
        if label not in self.pipelines:
            return
        
        pipeline = self.pipelines[label]
        filtered, artifacts = pipeline.process_chunk(timestamp, samples)
        
        # Record raw EEG
        if self.recorder.is_recording:
            self.recorder.write_eeg(label, timestamp, samples)
            if artifacts:
                self.recorder.write_artifacts(timestamp, label, artifacts)

        if artifacts:
            did = self._make_gateway_device_id(pipeline)
            fs = self.config.filters.sample_rate
            base_ts = int(timestamp * 1000)
            events_out = []
            for ev in artifacts:
                events_out.append(
                    {
                        "kind": ev.type,
                        "channels": list(ev.channels),
                        "ts": base_ts,
                        "durationMs": int(ev.duration_samples * 1000 / fs),
                        "amplitude": float(ev.amplitude),
                    }
                )
            try:
                self.osc.send_json_to_gateway(
                    f"/neiry/{did}/artifact.v1", {"events": events_out}
                )
            except Exception as exc:
                print(f"[Engine] artifact.v1 emit failed ({label}): {exc}")
    
    def _update_loop(self):
        """Periodic output loop.

        G0: high-rate frame tick (default 30 Hz) drives one OSC bundle per
        tick to Gateway. Per-message TD output and slow-rate work (recorder,
        calibration check, average) run on a separate ~1 Hz subcycle so we
        do not flood TD or rewrite identical CSV rows 30 times a second.
        """
        slow_interval_sec = 1.0
        last_slow_tick = 0.0

        while not self._stop_event.is_set():
            time.sleep(self.frame_interval_sec)

            if not self.running:
                continue

            now = time.time()
            do_slow = (now - last_slow_tick) >= slow_interval_sec

            # ---- Fast path: one OSC bundle to Gateway with the full snapshot.
            device_frames = []
            all_bandpowers: Dict[str, Dict[str, float]] = {}

            for label, pipeline in self.pipelines.items():
                if not pipeline.connected:
                    continue

                bandpower = pipeline.last_bandpower if pipeline.last_bandpower else None
                quality = pipeline.last_quality if pipeline.last_quality else None
                status = {
                    "connected": pipeline.connected,
                    "streaming": pipeline.streaming,
                }

                device_frames.append({
                    "label": label,
                    "serial": pipeline.serial,
                    "mac": pipeline.mac,
                    "bandpower": bandpower,
                    "quality": quality,
                    "status": status,
                })

                if bandpower:
                    all_bandpowers[label] = bandpower

            sync_cfg = self.config.sync
            if sync_cfg.enabled and "rhythm_match" in sync_cfg.metrics:
                interval = max(1e-3, float(sync_cfg.update_interval_sec))
                if self._last_sync_recompute_at is None:
                    self._last_sync_recompute_at = now
                elif (now - self._last_sync_recompute_at) >= interval:
                    self._last_sync_recompute_at = now
                    snap: Dict[str, Dict[str, float]] = {}
                    for label, pipeline in self.pipelines.items():
                        if not pipeline.connected or not pipeline.last_bandpower:
                            continue
                        snap[label] = dict(pipeline.last_bandpower)
                    self.sync.update(snap)
                    pairs = self.sync.compute_rhythm_match()
                    self._last_sync_osc_pairs = pairs or None
                    self._sync_pairs_emitted_total += len(pairs)

                    if self.recorder.is_recording:
                        rec_int = max(1e-3, float(sync_cfg.update_interval_sec))
                        if self._last_sync_record_at is None:
                            self._last_sync_record_at = now
                        elif (now - self._last_sync_record_at) >= rec_int:
                            self._last_sync_record_at = now
                            matrix = {
                                "pairs": pairs,
                                "dom_min_share": float(sync_cfg.dom_min_share),
                                "dom_min_edge": float(sync_cfg.dom_min_edge),
                                "bands": list(sync_cfg.bands),
                            }
                            self.recorder.write_sync(now, "default", matrix)
            else:
                self._last_sync_osc_pairs = None
                self._last_sync_recompute_at = None
                self._last_sync_record_at = None

            try:
                self.osc.send_frame_to_gateway(
                    device_frames=device_frames,
                    sync_pairs=self._last_sync_osc_pairs,
                    average_bandpower=None,
                )
            except Exception as exc:
                print(f"[Engine] Gateway bundle send failed: {exc}")

            # ---- Slow path: per-message TD output, recorder, calibration.
            if not do_slow:
                continue
            last_slow_tick = now

            for label, pipeline in self.pipelines.items():
                if pipeline.calibration_mode and pipeline.calibration_start_time is not None:
                    elapsed = time.time() - pipeline.calibration_start_time
                    prog = min(
                        1.0,
                        elapsed / max(1e-6, self.config.calibration_duration_sec),
                    )
                    self._emit_calibration_v1(label, "running", prog, None, None)

            if now - self._last_quality_v1_emit >= 1.0:
                self._last_quality_v1_emit = now
                for label, pipeline in self.pipelines.items():
                    if not pipeline.connected or not pipeline.last_quality:
                        continue
                    did = self._make_gateway_device_id(pipeline)
                    try:
                        self.osc.send_json_to_gateway(
                            f"/neiry/{did}/quality.v1",
                            {
                                "channels": dict(pipeline.last_quality),
                                "notOnHead": pipeline.quality.is_not_on_head(),
                                "ts": int(now * 1000),
                            },
                        )
                    except Exception as exc:
                        print(f"[Engine] quality.v1 emit failed ({label}): {exc}")

            for label, pipeline in self.pipelines.items():
                if not pipeline.connected or not pipeline.last_bandpower:
                    continue

                # Per-message TD (and Gateway in legacy bundle_mode=False).
                self.osc.send_bandpower(
                    label, pipeline.serial, pipeline.mac, pipeline.last_bandpower
                )
                if pipeline.last_quality:
                    self.osc.send_quality(
                        label, pipeline.serial, pipeline.mac, pipeline.last_quality
                    )
                self.osc.send_status(
                    label,
                    pipeline.serial,
                    pipeline.mac,
                    connected=pipeline.connected,
                    streaming=pipeline.streaming,
                )

                if self.recorder.is_recording:
                    self.recorder.write_bandpower(
                        now, label, pipeline.serial, pipeline.last_bandpower
                    )
                    if pipeline.last_quality:
                        self.recorder.write_quality(
                            now, label, pipeline.last_quality
                        )

                calib_result = pipeline.check_calibration()
                if calib_result:
                    print(f"[Device {label}] Calibration results: {calib_result}")
                    self._emit_calibration_v1(label, "done", 1.0, calib_result, None)

            if all_bandpowers:
                self.osc.send_average_bandpower(all_bandpowers)

            # TODO: Real impedance measurement is not yet available.
            # The old stub sent fake 250 kOhm values which mislead operators.
            # Disable emission until the hardware pipeline provides genuine values.
            # if now - self._last_impedance_check > self.config.impedance_check_interval_sec:
            #     self._last_impedance_check = now
            #     for label, pipeline in self.pipelines.items():
            #         if not pipeline.connected:
            #             continue
            #         did = self._make_gateway_device_id(pipeline)
            #         try:
            #             self.osc.send_json_to_gateway(
            #                 f"/neiry/{did}/impedance.v1",
            #                 {"channels": measured, "ts": int(now * 1000)},
            #             )
            #         except Exception as exc:
            #             print(f"[Engine] impedance.v1 emit failed ({label}): {exc}")

            if self.recorder.is_recording != self._prev_recording_active:
                self._prev_recording_active = self.recorder.is_recording
                self._emit_session_status_v1()
    
    def get_stats(self) -> dict:
        """Get engine statistics."""
        last_pairs = self._last_sync_osc_pairs or []
        return {
            'running': self.running,
            'sync_pairs_emitted': int(self._sync_pairs_emitted_total),
            'sync_last_pair_count': len(last_pairs),
            'devices': {
                label: {
                    'connected': p.connected,
                    'streaming': p.streaming,
                    'samples': p.samples_processed,
                    'bandpower': p.last_bandpower,
                    'quality': p.last_quality,
                }
                for label, p in self.pipelines.items()
            },
            'lsl': self.lsl.get_stats(),
            'recording': {
                'active': self.recorder.is_recording,
                'path': self.recorder.get_session_path(),
            },
        }


def main():
    """Entry point."""
    config_path = os.environ.get("DSP_CONFIG", "apps/dsp-engine/config.json")
    config = load_config(config_path)

    # G-B: optional env forces compact Gateway OSC (same name as Gateway docs).
    compact_env = os.environ.get("GATEWAY_OSC_COMPACT_MODE", "").strip().lower()
    if compact_env in ("1", "true", "yes", "on"):
        config.osc.compact_gateway = True
        print("[Main] G-B: GATEWAY_OSC_COMPACT_MODE — DSP will send /neiry/compact/v1 to Gateway.")

    engine = DSPEngine(config)
    engine.init_devices()
    # HTTP /api/* must be reachable while LSL outlets are still booting
    # (audit servicesUp waits on 8082 before DSP has any streams).
    engine._ensure_control_server_started()

    # Connect: single shared resolve_streams() under the hood, so a longer
    # wait is cheap and lets late-arriving outlets register.
    connect_timeout = float(os.environ.get("DSP_CONNECT_TIMEOUT", "10.0"))
    poll_sec = float(os.environ.get("DSP_CONNECT_POLL_SEC", "5.0"))
    exit_if_no_lsl = os.environ.get("DSP_EXIT_IF_NO_LSL", "").strip().lower() in (
        "1",
        "true",
        "yes",
        "on",
    )

    results = engine.connect(timeout=connect_timeout)
    print(f"[Main] Connection results: {results}")

    if not any(results.values()):
        if exit_if_no_lsl:
            print("[Main] No devices connected. Exiting (DSP_EXIT_IF_NO_LSL=true).")
            return
        print(
            "[Main] No LSL EEG streams yet — waiting for CLI/headsets "
            f"(retry every {poll_sec}s; Ctrl+C to stop). "
            "Set DSP_EXIT_IF_NO_LSL=1 to exit immediately when nothing resolves."
        )
        while not any(results.values()):
            time.sleep(poll_sec)
            results = engine.connect(timeout=connect_timeout)
            print(f"[Main] Connection results: {results}")

    # Start
    engine.start()
    
    # Auto-start recording if configured (or explicitly requested via env)
    auto_record_env = os.environ.get("DSP_AUTO_RECORD", "").strip().lower()
    auto_record = config.recorder.auto_start_on_stream or auto_record_env in ("1", "true", "yes")
    if auto_record:
        engine.start_recording()
        print(f"[Main] Recording auto-started (env={auto_record_env or 'unset'}).")
    
    # Run until interrupted
    def signal_handler(sig, frame):
        print("\n[Main] Shutting down...")
        engine.stop()
        sys.exit(0)
    
    signal.signal(signal.SIGINT, signal_handler)
    signal.signal(signal.SIGTERM, signal_handler)
    
    print("[Main] Press Ctrl+C to stop.")
    while engine.running:
        time.sleep(1)
        stats = engine.get_stats()
        active = sum(1 for d in stats['devices'].values() if d['streaming'])
        print(f"[Main] Active devices: {active}/{len(stats['devices'])}, "
              f"Recording: {stats['recording']['active']}")

        # Machine-readable stats line for gate scripts (one JSON per second).
        # Schema: { ts, devices: { label: {connected, streaming, samples} },
        #          connected_count, streaming_count, recording: bool }
        gate_stats = {
            "ts": time.time(),
            "devices": {
                label: {
                    "connected": d["connected"],
                    "streaming": d["streaming"],
                    "samples": d["samples"],
                }
                for label, d in stats["devices"].items()
            },
            "connected_count": sum(
                1 for d in stats["devices"].values() if d["connected"]
            ),
            "streaming_count": active,
            "recording": stats["recording"]["active"],
            "sync_pairs_emitted": stats.get("sync_pairs_emitted", 0),
            "sync_last_pair_count": stats.get("sync_last_pair_count", 0),
        }
        print(f"[stats] {json.dumps(gate_stats, separators=(',', ':'))}", flush=True)


if __name__ == "__main__":
    main()
