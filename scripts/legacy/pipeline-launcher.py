#!/usr/bin/env python3
# DEPRECATED (2026-04-26): This script has been moved to scripts/legacy/.
# Reason: Broken paths (apps/cli/src/index.ts moved to core/), legacy Python modules
#         (lsl-bandpower-osc.py, lsl-intersync-osc.py) relocated to apps/cli/src/legacy/.
# Use instead: .\scripts\start-services.ps1
"""

"""
pipeline-launcher.py — Unified launcher + HTTP Control Server for the Neiry EEG pipeline.

Starts all components in correct order, manages their lifecycle,
and exposes an HTTP API for remote control from the browser.

Usage:
    python pipeline-launcher.py --mode sim --devices 3
    python pipeline-launcher.py --mode real --devices 2
    python pipeline-launcher.py --mode test --devices 3
    python pipeline-launcher.py --mode test --signal sine_beta

HTTP API (port 9000):
    GET  /api/status          -> JSON with all module statuses
    POST /api/cmd             -> { "action": "...", "module": "..." }
    GET  /api/config          -> current configuration

Actions:
    start_sim, start_real, stop_all, restart_all
    start_module, stop_module (with module name)
"""

from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
import threading
import time
from pathlib import Path
from http.server import HTTPServer, BaseHTTPRequestHandler
from socketserver import ThreadingMixIn

# ---------------------------------------------------------------------------
# Default configuration
# ---------------------------------------------------------------------------

DEFAULT_CONFIG = {
    "osc_port": 7002,
    "ws_port": 8080,
    "http_port": 3000,
    "control_port": 9000,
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
    "test_bridge": PROJECT_ROOT / "apps" / "cli" / "src" / "test-bridge.py",
}

# Module definitions: name -> { order, description, depends_on }
MODULES = {
    "lsl_source": {
        "order": 1,
        "name": "LSL Source",
        "description": "LSL EEG stream source (simulator or real CLI)",
        "depends_on": [],
    },
    "bandpower": {
        "order": 2,
        "name": "Bandpower",
        "description": "FFT band-power processor",
        "depends_on": ["lsl_source"],
    },
    "intersync": {
        "order": 3,
        "name": "Inter-Sync",
        "description": "Inter-brain synchrony metrics",
        "depends_on": ["lsl_source"],
    },
    "osc_bridge": {
        "order": 4,
        "name": "OSC Bridge",
        "description": "OSC to WebSocket bridge",
        "depends_on": ["bandpower", "intersync"],
    },
    "http_server": {
        "order": 5,
        "name": "HTTP Server",
        "description": "Static file server for visualizer",
        "depends_on": [],
    },
}

# ---------------------------------------------------------------------------
# Global state (shared between launcher and HTTP handler)
# ---------------------------------------------------------------------------

launcher_state = {
    "mode": "sim",          # "sim" | "real" | "stopped"
    "modules": {},          # module_id -> { process, status, log, start_time }
    "config": {},
    "devices": 3,
    "no_sync": False,
}


# ---------------------------------------------------------------------------
# Process management
# ---------------------------------------------------------------------------

def start_module(module_id: str, cmd: list[str], cwd: Path | None = None, shell: bool = False) -> subprocess.Popen:
    """Start a subprocess and register it in global state."""
    name = MODULES.get(module_id, {}).get("name", module_id)
    print(f"[LAUNCHER] Starting {name}...", flush=True)
    p = subprocess.Popen(
        cmd,
        cwd=cwd or PROJECT_ROOT,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        bufsize=1,
        shell=shell,
    )
    launcher_state["modules"][module_id] = {
        "process": p,
        "status": "running",
        "log": [],
        "start_time": time.time(),
    }
    # Start log reader thread
    threading.Thread(target=_log_reader, args=(module_id, p), daemon=True).start()
    return p


def _log_reader(module_id: str, p: subprocess.Popen) -> None:
    """Read stdout from a process and store in module log."""
    if p.stdout is None:
        return
    try:
        for line in p.stdout:
            line = line.rstrip()
            if not line:
                continue
            mod = launcher_state["modules"].get(module_id)
            if mod:
                mod["log"].append(line)
                if len(mod["log"]) > 50:
                    mod["log"].pop(0)
    except Exception:
        pass


def stop_module(module_id: str) -> None:
    """Stop a specific module."""
    mod = launcher_state["modules"].get(module_id)
    if not mod:
        return
    p = mod.get("process")
    if p and p.poll() is None:
        p.terminate()
        time.sleep(0.5)
        if p.poll() is None:
            p.kill()
            p.wait()
    mod["status"] = "stopped"
    mod["process"] = None
    print(f"[LAUNCHER] Stopped {MODULES.get(module_id, {}).get('name', module_id)}", flush=True)


def get_module_status(module_id: str) -> dict:
    """Get current status of a module."""
    mod = launcher_state["modules"].get(module_id)
    if not mod:
        return {"status": "stopped", "pid": None, "uptime": 0, "log": []}
    p = mod.get("process")
    if p:
        ret = p.poll()
        if ret is not None:
            mod["status"] = "error" if ret != 0 else "stopped"
    status = mod.get("status", "stopped")
    pid = p.pid if (p and p.poll() is None) else None
    uptime = time.time() - mod.get("start_time", 0) if status == "running" else 0
    return {
        "status": status,
        "pid": pid,
        "uptime": round(uptime, 1),
        "log": mod.get("log", [])[-10:],
    }


def shutdown_all() -> None:
    """Terminate all running modules."""
    for module_id in list(launcher_state["modules"].keys()):
        stop_module(module_id)
    print("[LAUNCHER] All modules stopped", flush=True)


def _wait_for_port(port: int, timeout: float = 10.0) -> bool:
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


# ---------------------------------------------------------------------------
# Module command builders
# ---------------------------------------------------------------------------

def build_lsl_source_cmd(mode: str, devices: int) -> list[str] | None:
    """Build command for LSL source module."""
    py = sys.executable
    if mode == "sim":
        return [py, str(PATHS["simulator"])]
    else:
        # Real mode: CLI must be started manually or we start it
        return ["npx", "tsx", str(PATHS["cli"]), "--auto", "--max-devices", str(devices)]


def build_bandpower_cmd(config: dict) -> list[str]:
    """Build command for bandpower module."""
    py = sys.executable
    return [
        py, str(PATHS["bandpower"]),
        "--osc-port", str(config["osc_port"]),
        "--bands", *config["bands"],
        "--window", str(config["window_sec"]),
        "--ema", str(config["ema"]),
        "--rate", str(config["rate"]),
        "--lsl-timeout", "0.5",
    ]


def build_intersync_cmd(config: dict) -> list[str]:
    """Build command for intersync module."""
    py = sys.executable
    return [
        py, str(PATHS["intersync"]),
        "--osc-port", str(config["osc_port"]),
        "--metrics", *config["metrics"],
        "--bands", *config["bands"],
        "--window", str(config["window_sec"]),
        "--rate", "10",
    ]


def build_bridge_cmd(config: dict) -> list[str]:
    """Build command for OSC bridge module."""
    py = sys.executable
    return [
        py, str(PATHS["bridge"]),
        "--osc-port", str(config["osc_port"]),
        "--ws-port", str(config["ws_port"]),
    ]


def build_http_server_cmd(config: dict) -> list[str]:
    """Build command for HTTP server module."""
    py = sys.executable
    return [py, "-m", "http.server", str(config["http_port"])]


# ---------------------------------------------------------------------------
# HTTP API Handler
# ---------------------------------------------------------------------------

class ThreadedHTTPServer(ThreadingMixIn, HTTPServer):
    """Handle requests in a separate thread."""
    allow_reuse_address = True


class APIHandler(BaseHTTPRequestHandler):
    """HTTP API handler for pipeline control."""

    def log_message(self, format, *args):
        # Suppress default logging
        pass

    def _send_json(self, data: dict, status: int = 200) -> None:
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.end_headers()
        self.wfile.write(json.dumps(data).encode())

    def do_OPTIONS(self):
        self.send_response(200)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.end_headers()

    def do_GET(self):
        if self.path == "/api/status":
            self._handle_status()
        elif self.path == "/api/config":
            self._handle_config()
        else:
            self._send_json({"error": "Not found"}, 404)

    def do_POST(self):
        if self.path == "/api/cmd":
            self._handle_cmd()
        else:
            self._send_json({"error": "Not found"}, 404)

    def _handle_status(self):
        """Return status of all modules."""
        modules_status = {}
        for module_id, info in MODULES.items():
            modules_status[module_id] = {
                "name": info["name"],
                "description": info["description"],
                "order": info["order"],
                **get_module_status(module_id),
            }
        self._send_json({
            "mode": launcher_state["mode"],
            "modules": modules_status,
        })

    def _handle_config(self):
        """Return current configuration."""
        self._send_json(launcher_state["config"])

    def _handle_cmd(self):
        """Handle control commands."""
        content_length = int(self.headers.get("Content-Length", 0))
        body = self.rfile.read(content_length).decode()
        try:
            cmd = json.loads(body)
        except json.JSONDecodeError:
            self._send_json({"error": "Invalid JSON"}, 400)
            return

        action = cmd.get("action")
        module_id = cmd.get("module")
        config = launcher_state["config"]

        if action == "start_sim":
            launcher_state["mode"] = "sim"
            _start_pipeline("sim")
            self._send_json({"success": True, "message": "Pipeline started in sim mode"})

        elif action == "start_real":
            launcher_state["mode"] = "real"
            _start_pipeline("real")
            self._send_json({"success": True, "message": "Pipeline started in real mode"})

        elif action == "start_test":
            launcher_state["mode"] = "test"
            launcher_state["test_signal"] = cmd.get("signal", "sine_alpha")
            launcher_state["test_duration"] = cmd.get("duration", 60)
            launcher_state["test_devices"] = cmd.get("devices", launcher_state["devices"])
            _start_pipeline("test")
            self._send_json({"success": True, "message": f"Pipeline started in test mode (signal={launcher_state['test_signal']})"})

        elif action == "stop_all":
            shutdown_all()
            launcher_state["mode"] = "stopped"
            self._send_json({"success": True, "message": "All modules stopped"})

        elif action == "restart_all":
            current_mode = launcher_state["mode"]
            shutdown_all()
            time.sleep(0.5)
            _start_pipeline(current_mode if current_mode != "stopped" else "sim")
            self._send_json({"success": True, "message": "Pipeline restarted"})

        elif action == "start_module":
            if not module_id or module_id not in MODULES:
                self._send_json({"error": f"Unknown module: {module_id}"}, 400)
                return
            self._start_single_module(module_id, config)
            self._send_json({"success": True, "message": f"Started {module_id}"})

        elif action == "stop_module":
            if not module_id or module_id not in MODULES:
                self._send_json({"error": f"Unknown module: {module_id}"}, 400)
                return
            stop_module(module_id)
            self._send_json({"success": True, "message": f"Stopped {module_id}"})

        elif action == "set_mode":
            new_mode = cmd.get("mode")
            if new_mode not in ("sim", "real"):
                self._send_json({"error": "mode must be 'sim' or 'real'"}, 400)
                return
            launcher_state["mode"] = new_mode
            self._send_json({"success": True, "message": f"Mode set to {new_mode}"})

        else:
            self._send_json({"error": f"Unknown action: {action}"}, 400)

    def _start_single_module(self, module_id: str, config: dict | None = None):
        """Start a single module by ID."""
        cfg = config or self.config
        mode = launcher_state["mode"]
        devices = launcher_state["devices"]

        if module_id == "lsl_source":
            cmd = build_lsl_source_cmd(mode, devices)
            if cmd:
                start_module(module_id, cmd)
        elif module_id == "bandpower":
            start_module(module_id, build_bandpower_cmd(cfg))
        elif module_id == "intersync":
            if devices >= 2 and not launcher_state["no_sync"]:
                start_module(module_id, build_intersync_cmd(cfg))
        elif module_id == "osc_bridge":
            start_module(module_id, build_bridge_cmd(cfg))
        elif module_id == "http_server":
            start_module(module_id, build_http_server_cmd(cfg), cwd=PATHS["visualizer_dir"])


def start_http_server(port: int) -> threading.Thread:
    """Start the HTTP control server in a background thread."""
    server = ThreadedHTTPServer(("0.0.0.0", port), APIHandler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    print(f"[HTTP] Control API on http://0.0.0.0:{port}", flush=True)
    print(f"[HTTP]  GET /api/status", flush=True)
    print(f"[HTTP]  GET /api/config", flush=True)
    print(f"[HTTP]  POST /api/cmd  {{action, module?}}", flush=True)
    return thread


# ---------------------------------------------------------------------------
# Pipeline startup
# ---------------------------------------------------------------------------

def _start_pipeline(mode: str):
    """Start the full pipeline in order."""
    config = launcher_state["config"]
    devices = launcher_state["devices"]
    py = sys.executable

    # 1. LSL Source
    if mode == "sim":
        start_module("lsl_source", [py, str(PATHS["simulator"])])
        time.sleep(2)
    elif mode == "test":
        # Test mode: synthetic signals with known band powers
        test_signal = launcher_state.get("test_signal", "sine_alpha")
        test_duration = launcher_state.get("test_duration", 60)
        test_devices = launcher_state.get("test_devices", devices)
        print(f"[LAUNCHER] TEST MODE: signal={test_signal}, devices={test_devices}, duration={test_duration}s", flush=True)
        start_module("lsl_source", [
            py, str(PATHS["test_bridge"]),
            "--signal", test_signal,
            "--devices", str(test_devices),
            "--duration", str(test_duration),
            "--osc-port", str(config["osc_port"]),
        ])
        time.sleep(2)
        # Mark bandpower/intersync as built-in (inside test-bridge)
        launcher_state["modules"]["bandpower"] = {
            "process": None,
            "status": "running (built-in)",
            "log": ["Bandpower DSP runs inside test-bridge.py"],
            "start_time": time.time(),
        }
        if test_devices >= 2 and not launcher_state["no_sync"]:
            launcher_state["modules"]["intersync"] = {
                "process": None,
                "status": "running (built-in)",
                "log": ["Intersync runs inside test-bridge.py"],
                "start_time": time.time(),
            }
    else:
        # Real mode: CLI must be started manually or via Start-Process
        print("[LAUNCHER] Real mode: ensure CLI is running (started manually)", flush=True)
        time.sleep(2)

    # 2. Bandpower
    if mode == "sim":
        print("[LAUNCHER] Waiting for LSL streams...", flush=True)
        time.sleep(2)
        start_module("bandpower", build_bandpower_cmd(config))
    elif mode == "real":
        print("[LAUNCHER] Real mode: bandpower DSP is built into CLI bridge", flush=True)
        time.sleep(2)
        launcher_state["modules"]["bandpower"] = {
            "process": None,
            "status": "running (built-in)",
            "log": ["Bandpower DSP runs inside lsl-bridge-with-dsp.py"],
            "start_time": time.time(),
        }

    # 3. Inter-Sync
    if mode == "sim" and devices >= 2 and not launcher_state["no_sync"]:
        start_module("intersync", build_intersync_cmd(config))
    elif mode == "real" and devices >= 2 and not launcher_state["no_sync"]:
        launcher_state["modules"]["intersync"] = {
            "process": None,
            "status": "running (built-in)",
            "log": ["Intersync runs inside lsl-bridge-with-dsp.py"],
            "start_time": time.time(),
        }

    # 4. OSC Bridge
    start_module("osc_bridge", build_bridge_cmd(config))

    # 5. HTTP Server
    start_module("http_server", build_http_server_cmd(config), cwd=PATHS["visualizer_dir"])


class PipelineLauncher:
    def __init__(self, args: argparse.Namespace):
        self.args = args
        self.config = self._load_config()
        launcher_state["config"] = self.config
        launcher_state["devices"] = args.devices
        launcher_state["no_sync"] = args.no_sync
        launcher_state["mode"] = args.mode
        launcher_state["test_signal"] = getattr(args, "test_signal", "sine_alpha")
        launcher_state["test_duration"] = getattr(args, "test_duration", 60)

    def _load_config(self) -> dict:
        """Load config from file or use defaults."""
        config = DEFAULT_CONFIG.copy()
        config_path = Path(self.args.config)
        if config_path.exists():
            with open(config_path) as f:
                config.update(json.load(f))
        return config

    def run(self) -> int:
        """Run the launcher with HTTP control server."""
        print("=" * 60, flush=True)
        print("Neiry Hyperscan — Pipeline Launcher + Control Server", flush=True)
        print("=" * 60, flush=True)
        print(f"Mode:      {self.args.mode}", flush=True)
        print(f"Devices:   {self.args.devices}", flush=True)
        print(f"OSC port:  {self.config['osc_port']}", flush=True)
        print(f"WS port:   {self.config['ws_port']}", flush=True)
        print(f"HTTP port: {self.config['http_port']}", flush=True)
        print(f"Control:   http://localhost:{self.config['control_port']}", flush=True)
        print("=" * 60, flush=True)

        # Validate paths
        for name, path in PATHS.items():
            if name == "visualizer_dir":
                continue
            if not path.exists():
                print(f"[ERROR] Missing: {path}", flush=True)
                return 1

        # Start HTTP control server
        start_http_server(self.config["control_port"])

        # Auto-start by default (unless --no-auto-start)
        if not self.args.no_auto_start:
            _start_pipeline(self.args.mode)
            print(f"[LAUNCHER] Auto-started pipeline in {self.args.mode} mode", flush=True)

        print("\n[LAUNCHER] Waiting for commands via HTTP API or Ctrl+C", flush=True)
        print(f"[LAUNCHER] Open visualizer: http://localhost:{self.config['http_port']}", flush=True)
        print("=" * 60, flush=True)

        # Monitor loop
        try:
            while True:
                for module_id, mod in list(launcher_state["modules"].items()):
                    p = mod.get("process")
                    if p:
                        ret = p.poll()
                        if ret is not None and ret != 0:
                            name = MODULES.get(module_id, {}).get("name", module_id)
                            print(f"[LAUNCHER] {name} exited with code {ret}", flush=True)
                            mod["status"] = "error"
                time.sleep(1)
        except KeyboardInterrupt:
            print("\n[LAUNCHER] Stopping pipeline...", flush=True)
            shutdown_all()
            return 0


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Launch the full Neiry EEG visualization pipeline with HTTP control API",
    )
    parser.add_argument(
        "--mode", choices=["sim", "real", "test"], default="sim",
        help="Pipeline mode: sim=fake EEG, real=real devices via CLI, test=synthetic validation signals",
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
    parser.add_argument(
        "--no-auto-start", action="store_true",
        help="Don't auto-start pipeline (wait for API commands)",
    )
    parser.add_argument(
        "--test-signal", default="sine_alpha",
        help="Test signal type for test mode (default: sine_alpha)",
    )
    parser.add_argument(
        "--test-duration", type=int, default=60,
        help="Test duration in seconds (default: 60)",
    )
    args = parser.parse_args()

    launcher = PipelineLauncher(args)
    return launcher.run()


if __name__ == "__main__":
    sys.exit(main())
