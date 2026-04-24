#!/usr/bin/env python3
"""
pipeline-launcher.py — Unified launcher for the full Neiry EEG pipeline.

Starts all components in correct order, manages their lifecycle,
and provides a single point of control.

Usage:
    python pipeline-launcher.py --mode sim --devices 3
    python pipeline-launcher.py --mode real --devices 2
    python pipeline-launcher.py --mode sim --no-sync

Components launched:
    sim mode:   lsl-simulator.py → bandpower → intersync → osc-bridge → http.server
    real mode:  cli/index.ts → bandpower → intersync → osc-bridge → http.server
"""

from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
import time
from pathlib import Path

# ---------------------------------------------------------------------------
# Default configuration
# ---------------------------------------------------------------------------

DEFAULT_CONFIG = {
    "osc_port": 7002,
    "ws_port": 8080,
    "http_port": 3000,
    "bands": ["theta", "alpha", "beta", "gamma"],
    "metrics": ["wpli", "plv"],
    "lsl_timeout": 5.0,
    "window_sec": 4.0,
    "ema": 0.3,
    "rate": 30.0,
}

# ---------------------------------------------------------------------------
# Paths relative to project root
# ---------------------------------------------------------------------------

PROJECT_ROOT = Path(__file__).parent.resolve()

PATHS = {
    "simulator": PROJECT_ROOT / "apps" / "visualizer" / "src" / "lsl-simulator.py",
    "bandpower": PROJECT_ROOT / "apps" / "cli" / "src" / "tools" / "lsl-bandpower-osc.py",
    "intersync": PROJECT_ROOT / "apps" / "cli" / "src" / "tools" / "lsl-intersync-osc.py",
    "bridge": PROJECT_ROOT / "apps" / "visualizer" / "src" / "osc-bridge.py",
    "visualizer_dir": PROJECT_ROOT / "apps" / "visualizer",
    "cli": PROJECT_ROOT / "apps" / "cli" / "src" / "index.ts",
}

# ---------------------------------------------------------------------------
# Process management
# ---------------------------------------------------------------------------

class PipelineLauncher:
    def __init__(self, args: argparse.Namespace):
        self.args = args
        self.processes: list[subprocess.Popen] = []
        self.config = self._load_config()

    def _load_config(self) -> dict:
        """Load config from file or use defaults."""
        config = DEFAULT_CONFIG.copy()
        config_path = Path(self.args.config)
        if config_path.exists():
            with open(config_path) as f:
                config.update(json.load(f))
        return config

    def _start(self, name: str, cmd: list[str], cwd: Path | None = None) -> subprocess.Popen:
        """Start a subprocess and track it."""
        print(f"[LAUNCHER] Starting {name}...")
        p = subprocess.Popen(
            cmd,
            cwd=cwd or PROJECT_ROOT,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            bufsize=1,
        )
        self.processes.append(p)
        return p

    def _print_output(self, p: subprocess.Popen, prefix: str) -> None:
        """Print prefixed output from a process (non-blocking)."""
        if p.stdout is None:
            return
        for line in p.stdout:
            line = line.rstrip()
            if line:
                print(f"[{prefix}] {line}")

    def _wait_for_port(self, port: int, timeout: float = 10.0) -> bool:
        """Wait until a port is listening."""
        import socket
        start = time.time()
        while time.time() - start < timeout:
            try:
                with socket.create_connection(("127.0.0.1", port), timeout=0.5):
                    return True
            except OSError:
                time.sleep(0.2)
        return False

    def run(self) -> int:
        """Run the full pipeline."""
        print("=" * 60)
        print("Neiry Hyperscan — Pipeline Launcher")
        print("=" * 60)
        print(f"Mode:      {self.args.mode}")
        print(f"Devices:   {self.args.devices}")
        print(f"OSC port:  {self.config['osc_port']}")
        print(f"WS port:   {self.config['ws_port']}")
        print(f"HTTP port: {self.config['http_port']}")
        print("=" * 60)

        # Validate paths
        for name, path in PATHS.items():
            if name == "visualizer_dir":
                continue
            if not path.exists():
                print(f"[ERROR] Missing: {path}")
                return 1

        py = sys.executable
        osc_port = str(self.config["osc_port"])
        bands = self.config["bands"]
        metrics = self.config["metrics"]

        # -------------------------------------------------------------------
        # 1. LSL Source
        # -------------------------------------------------------------------
        if self.args.mode == "sim":
            self._start("LSL Simulator", [py, str(PATHS["simulator"])])
            print("[LAUNCHER] Waiting for simulator to start...")
            time.sleep(2)
        else:
            print("[LAUNCHER] Real mode: start CLI manually with:")
            print(f"  npx tsx {PATHS['cli']} --auto --max-devices {self.args.devices}")
            print("[LAUNCHER] Waiting for LSL streams from CLI...")
            # In real mode, user starts CLI separately
            input("Press Enter when CLI is streaming...")

        # -------------------------------------------------------------------
        # 2. Band Power Processor
        # -------------------------------------------------------------------
        bp_cmd = [
            py, str(PATHS["bandpower"]),
            "--osc-port", osc_port,
            "--bands", *bands,
            "--window", str(self.config["window_sec"]),
            "--ema", str(self.config["ema"]),
            "--rate", str(self.config["rate"]),
        ]
        self._start("Band Power", bp_cmd)

        # -------------------------------------------------------------------
        # 3. Inter-Sync Processor (only if >= 2 devices)
        # -------------------------------------------------------------------
        if self.args.devices >= 2 and not self.args.no_sync:
            sync_cmd = [
                py, str(PATHS["intersync"]),
                "--osc-port", osc_port,
                "--metrics", *metrics,
                "--bands", *bands,
                "--window", str(self.config["window_sec"]),
                "--rate", "10",
            ]
            self._start("Inter-Sync", sync_cmd)

        # -------------------------------------------------------------------
        # 4. OSC Bridge
        # -------------------------------------------------------------------
        bridge_cmd = [
            py, str(PATHS["bridge"]),
            "--osc-port", osc_port,
            "--ws-port", str(self.config["ws_port"]),
        ]
        self._start("OSC Bridge", bridge_cmd)

        # Wait for bridge
        print("[LAUNCHER] Waiting for bridge...")
        if self._wait_for_port(self.config["ws_port"], timeout=5):
            print("[LAUNCHER] Bridge is ready")
        else:
            print("[LAUNCHER] Bridge may not be ready yet")

        # -------------------------------------------------------------------
        # 5. HTTP Server
        # -------------------------------------------------------------------
        http_cmd = [py, "-m", "http.server", str(self.config["http_port"])]
        self._start("HTTP Server", http_cmd, cwd=PATHS["visualizer_dir"])

        print("=" * 60)
        print(f"Pipeline running!")
        print(f"Open: http://localhost:{self.config['http_port']}")
        print("Press Ctrl+C to stop")
        print("=" * 60)

        # -------------------------------------------------------------------
        # Monitor processes
        # -------------------------------------------------------------------
        try:
            while True:
                for p in self.processes:
                    ret = p.poll()
                    if ret is not None and ret != 0:
                        print(f"[LAUNCHER] Process exited with code {ret}")
                time.sleep(0.5)
        except KeyboardInterrupt:
            print("\n[LAUNCHER] Stopping pipeline...")
            self.shutdown()
            return 0

    def shutdown(self) -> None:
        """Terminate all processes."""
        for p in self.processes:
            if p.poll() is None:
                p.terminate()
        # Wait for graceful shutdown
        time.sleep(1)
        # Force kill if still running
        for p in self.processes:
            if p.poll() is None:
                p.kill()
                p.wait()
        print("[LAUNCHER] All processes stopped")


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Launch the full Neiry EEG visualization pipeline",
    )
    parser.add_argument(
        "--mode", choices=["sim", "real"], default="sim",
        help="Pipeline mode: sim=fake EEG, real=real devices via CLI",
    )
    parser.add_argument(
        "--devices", type=int, default=3,
        help="Number of devices (default: 3)",
    )
    parser.add_argument(
        "--no-sync", action="store_true",
        help="Skip inter-sync module (for single device)",
    )
    parser.add_argument(
        "--config", default="pipeline-config.json",
        help="Path to config file (default: pipeline-config.json)",
    )
    args = parser.parse_args()

    launcher = PipelineLauncher(args)
    return launcher.run()


if __name__ == "__main__":
    sys.exit(main())
