"""G-D D-3: HTTP control surface for the DSP Engine.

Gateway proxies dashboard commands here when ``scope`` is ``session``,
``calibration``, or ``bipolar``. The server runs in a background asyncio loop
on its own thread so the synchronous DSP main loop is undisturbed.

Endpoints (all JSON):

* ``GET  /api/status``                       -> recorder + per-device calibration
* ``POST /api/session/start``                -> start recording
                                                (body: ``{"devices": ["1","3"]?}``)
* ``POST /api/session/stop``                 -> stop recording
* ``POST /api/calibration/start``            -> start 30s calibration
                                                (body: ``{"deviceId": "1"}``)
* ``POST /api/bipolar/{label}``              -> toggle bipolar derivation
                                                (body: ``{"enabled": true}``)

The service binds to ``127.0.0.1:DSP_CONTROL_PORT`` (default 8082) and is
loopback-only on purpose — there is no auth.
"""
from __future__ import annotations

import asyncio
import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any, Optional, cast

try:
    from aiohttp import web
except Exception as exc:  # pragma: no cover - aiohttp may be missing on minimal hosts
    web = None  # type: ignore
    _import_error: Optional[BaseException] = exc
else:
    _import_error = None


class DSPControlServer:
    """Thin HTTP wrapper around the live :class:`DSPEngine` instance."""

    def __init__(self, engine: Any, host: str = "127.0.0.1", port: int = 8082):
        self.engine = engine
        self.host = host
        self.port = port
        self._loop: Optional[asyncio.AbstractEventLoop] = None
        self._thread: Optional[threading.Thread] = None
        self._runner: Optional["web.AppRunner"] = None  # type: ignore[name-defined]
        self._stop_event = threading.Event()
        self._httpd: Optional[ThreadingHTTPServer] = None

    # --- Lifecycle -----------------------------------------------------

    def start(self) -> None:
        if self._thread and self._thread.is_alive():
            return
        if web is not None:
            self._thread = threading.Thread(
                target=self._run, name="dsp-control-server", daemon=True
            )
            self._thread.start()
            return
        print(
            f"[ControlServer] aiohttp unavailable ({_import_error!r}); "
            "using stdlib ThreadingHTTPServer fallback."
        )
        self._thread = threading.Thread(
            target=self._run_stdlib, name="dsp-control-server-stdlib", daemon=True
        )
        self._thread.start()

    def stop(self) -> None:
        if self._httpd is not None:
            try:
                self._httpd.shutdown()
            except Exception:
                pass
            if self._thread:
                self._thread.join(timeout=3.0)
            self._httpd = None
            self._thread = None
            return
        if not self._loop or not self._thread:
            return
        self._stop_event.set()
        if self._loop.is_running():
            self._loop.call_soon_threadsafe(self._loop.stop)
        self._thread.join(timeout=3.0)

    # --- stdlib fallback (no aiohttp) ---------------------------------

    def _status_payload(self) -> dict[str, Any]:
        return {
            "ok": True,
            "recording": getattr(self.engine.recorder, "is_recording", False),
            "session_path": self.engine.recorder.get_session_path(),
            "devices": {
                label: {
                    "calibration_mode": pipeline.calibration_mode,
                    "bipolar_mode": pipeline.bipolar_mode,
                    "connected": pipeline.connected,
                    "streaming": pipeline.streaming,
                }
                for label, pipeline in self.engine.pipelines.items()
            },
        }

    def _run_stdlib(self) -> None:
        engine = self.engine
        outer = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *_args: object, **_kwargs: object) -> None:
                return

            def _send_json(self, code: int, obj: dict[str, Any]) -> None:
                body = json.dumps(obj).encode("utf-8")
                self.send_response(code)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def _read_json_body(self) -> dict[str, Any]:
                length = int(self.headers.get("Content-Length", 0))
                raw = self.rfile.read(length) if length > 0 else b"{}"
                try:
                    return cast(dict[str, Any], json.loads(raw.decode("utf-8")))
                except json.JSONDecodeError:
                    return {}

            def do_GET(self) -> None:
                path = self.path.split("?", 1)[0]
                if path != "/api/status":
                    self.send_error(404)
                    return
                self._send_json(200, outer._status_payload())

            def do_POST(self) -> None:
                path = self.path.split("?", 1)[0]
                body = self._read_json_body()
                if path == "/api/session/start":
                    engine.requested_recording_devices = body.get("devices") or None
                    try:
                        engine.start_recording()
                    except Exception as exc:
                        self._send_json(500, {"ok": False, "error": str(exc)})
                        return
                    self._send_json(
                        200,
                        {
                            "ok": True,
                            "recording": engine.recorder.is_recording,
                            "session_path": engine.recorder.get_session_path(),
                        },
                    )
                    return
                if path == "/api/session/stop":
                    try:
                        engine.stop_recording()
                    except Exception as exc:
                        self._send_json(500, {"ok": False, "error": str(exc)})
                        return
                    self._send_json(200, {"ok": True, "recording": False})
                    return
                if path == "/api/calibration/start":
                    device_id = str(body.get("deviceId", "")).strip()
                    if not device_id:
                        self._send_json(400, {"ok": False, "error": "deviceId is required"})
                        return
                    label = engine.resolve_pipeline_label(device_id)
                    if label is None:
                        self._send_json(
                            404, {"ok": False, "error": f"unknown device: {device_id}"}
                        )
                        return
                    pipeline = engine.pipelines[label]
                    pipeline.start_calibration()
                    engine.notify_calibration_started(device_id)
                    self._send_json(
                        200,
                        {
                            "ok": True,
                            "deviceId": device_id,
                            "duration_sec": engine.config.calibration_duration_sec,
                        },
                    )
                    return
                if path.startswith("/api/bipolar/"):
                    label = path[len("/api/bipolar/") :].strip("/")
                    enabled = bool(body.get("enabled", False))
                    pipeline = engine.pipelines.get(label)
                    if pipeline is None:
                        self._send_json(
                            404, {"ok": False, "error": f"unknown device: {label}"}
                        )
                        return
                    pipeline.bipolar_mode = enabled
                    self._send_json(
                        200,
                        {"ok": True, "deviceId": label, "bipolar": pipeline.bipolar_mode},
                    )
                    return
                self.send_error(404)

        self._httpd = ThreadingHTTPServer((self.host, self.port), Handler)
        print(
            f"[ControlServer] stdlib HTTP on http://{self.host}:{self.port} "
            "(GET /api/status, POST session|calibration|bipolar)"
        )
        self._httpd.serve_forever(poll_interval=0.5)

    # --- aiohttp path --------------------------------------------------

    def _run(self) -> None:
        assert web is not None
        self._loop = asyncio.new_event_loop()
        asyncio.set_event_loop(self._loop)
        try:
            self._loop.run_until_complete(self._serve())
            self._loop.run_forever()
        except Exception as exc:  # pragma: no cover
            print(f"[ControlServer] event loop crashed: {exc!r}")
        finally:
            try:
                if self._runner is not None:
                    self._loop.run_until_complete(self._runner.cleanup())
            except Exception:
                pass
            self._loop.close()

    async def _serve(self) -> None:
        assert web is not None
        app = web.Application()
        app.router.add_get("/api/status", self._handle_status)
        app.router.add_post("/api/session/start", self._handle_session_start)
        app.router.add_post("/api/session/stop", self._handle_session_stop)
        app.router.add_post("/api/calibration/start", self._handle_calibration_start)
        app.router.add_post("/api/bipolar/{label}", self._handle_bipolar)

        runner = web.AppRunner(app)
        await runner.setup()
        self._runner = runner
        site = web.TCPSite(runner, self.host, self.port)
        await site.start()
        print(
            f"[ControlServer] HTTP listening on http://{self.host}:{self.port} "
            f"(POST /api/session/start|stop, /api/calibration/start, /api/bipolar/<label>)"
        )

    # --- Handlers ------------------------------------------------------

    async def _handle_status(self, _request: "web.Request") -> "web.Response":  # type: ignore[name-defined]
        return web.json_response(self._status_payload())

    async def _handle_session_start(self, request: "web.Request") -> "web.Response":  # type: ignore[name-defined]
        try:
            body = await request.json()
        except Exception:
            body = {}
        # Currently `devices` filter is informational; recorder always opens
        # CSVs for every registered pipeline. Stored on engine for D-6 wiring.
        self.engine.requested_recording_devices = body.get("devices") or None
        try:
            self.engine.start_recording()
        except Exception as exc:
            return web.json_response(
                {"ok": False, "error": str(exc)}, status=500
            )
        return web.json_response(
            {
                "ok": True,
                "recording": self.engine.recorder.is_recording,
                "session_path": self.engine.recorder.get_session_path(),
            }
        )

    async def _handle_session_stop(self, _request: "web.Request") -> "web.Response":  # type: ignore[name-defined]
        try:
            self.engine.stop_recording()
        except Exception as exc:
            return web.json_response(
                {"ok": False, "error": str(exc)}, status=500
            )
        return web.json_response({"ok": True, "recording": False})

    async def _handle_calibration_start(self, request: "web.Request") -> "web.Response":  # type: ignore[name-defined]
        try:
            body = await request.json()
        except Exception:
            body = {}
        device_id = str(body.get("deviceId", "")).strip()
        if not device_id:
            return web.json_response(
                {"ok": False, "error": "deviceId is required"}, status=400
            )
        label = self.engine.resolve_pipeline_label(device_id)
        if label is None:
            return web.json_response(
                {"ok": False, "error": f"unknown device: {device_id}"}, status=404
            )
        pipeline = self.engine.pipelines[label]
        pipeline.start_calibration()
        self.engine.notify_calibration_started(device_id)
        return web.json_response(
            {
                "ok": True,
                "deviceId": device_id,
                "duration_sec": self.engine.config.calibration_duration_sec,
            }
        )

    async def _handle_bipolar(self, request: "web.Request") -> "web.Response":  # type: ignore[name-defined]
        label = request.match_info.get("label", "")
        try:
            body = await request.json()
        except Exception:
            body = {}
        enabled = bool(body.get("enabled", False))
        pipeline = self.engine.pipelines.get(label)
        if pipeline is None:
            return web.json_response(
                {"ok": False, "error": f"unknown device: {label}"}, status=404
            )
        pipeline.bipolar_mode = enabled
        return web.json_response(
            {"ok": True, "deviceId": label, "bipolar": pipeline.bipolar_mode}
        )
