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
import threading
from typing import Any, Optional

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

    # --- Lifecycle -----------------------------------------------------

    def start(self) -> None:
        if web is None:
            print(
                f"[ControlServer] aiohttp unavailable ({_import_error!r}); "
                "DSP control endpoints disabled."
            )
            return
        if self._thread and self._thread.is_alive():
            return
        self._thread = threading.Thread(
            target=self._run, name="dsp-control-server", daemon=True
        )
        self._thread.start()

    def stop(self) -> None:
        if not self._loop or not self._thread:
            return
        self._stop_event.set()
        if self._loop.is_running():
            self._loop.call_soon_threadsafe(self._loop.stop)
        self._thread.join(timeout=3.0)

    # --- Internal ------------------------------------------------------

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
        data: dict[str, Any] = {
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
        return web.json_response(data)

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
        pipeline = self.engine.pipelines.get(device_id)
        if pipeline is None:
            return web.json_response(
                {"ok": False, "error": f"unknown device: {device_id}"}, status=404
            )
        pipeline.start_calibration()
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
