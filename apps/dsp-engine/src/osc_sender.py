"""OSC output sender for TouchDesigner and Gateway.

Two output channels with different policies:

- TouchDesigner (``td_*``): per-message OSC via :class:`SimpleUDPClient`.
  TD's ``OSC In CHOP`` does not reliably parse OSC bundles with multiple
  messages, so the TD-facing channel intentionally stays simple.

- Gateway (``gateway_*``): when ``bundle_mode=True`` (G0 default) callers
  use :meth:`OSCSender.send_frame_to_gateway` to deliver one OSC bundle per
  tick. When ``bundle_mode=False`` Gateway receives the same per-message
  stream as TD (debug / legacy fallback).
"""
import json
import time
from typing import Dict, Iterable, List, Optional, Tuple

from pythonosc import osc_bundle_builder, osc_message_builder, udp_client

# Stay below typical Ethernet MTU (1500) minus IP+UDP headers (~28). One frame
# for 12 devices × 11 fields ≈ 4.3 KB, so we split into smaller bundles when
# the projected size exceeds this budget. On localhost loopback this rarely
# matters, but distributed DSP / Gateway deployments avoid IP fragmentation.
MAX_BUNDLE_BYTES = 1400


class OSCSender:
    """Send bandpower, quality, and status via OSC."""

    def __init__(
        self,
        td_host: str = "127.0.0.1",
        td_port: int = 7002,
        gateway_host: str = "127.0.0.1",
        gateway_port: int = 7000,
        device_id_mode: str = "label",
        bundle_mode: bool = True,
        compact_gateway: bool = False,
    ):
        self.td_client = udp_client.SimpleUDPClient(td_host, td_port)
        # SimpleUDPClient is kept for legacy / bundle_mode=False path.
        self.gateway_client = udp_client.SimpleUDPClient(gateway_host, gateway_port)
        # UDPClient is needed for .send(bundle) — SimpleUDPClient only does messages.
        self.gateway_udp = udp_client.UDPClient(gateway_host, gateway_port)
        self.device_id_mode = device_id_mode
        self.bundle_mode = bundle_mode
        self.compact_gateway = compact_gateway

    def _make_device_id(self, label: str, serial: str, mac: str) -> str:
        """Generate device ID for OSC path."""
        if self.device_id_mode == "label":
            return label
        elif self.device_id_mode == "serial":
            return serial
        elif self.device_id_mode == "mac":
            return mac.replace(":", "").lower()[-6:]
        return label

    # ------------------------------------------------------------------
    # Per-message API (always used for TD; used for Gateway in legacy mode).
    # ------------------------------------------------------------------

    def send_bandpower(
        self,
        label: str,
        serial: str,
        mac: str,
        powers: Dict[str, float],
        timestamp: float = None,
    ):
        """Send bandpower to TD (always) and Gateway (if not bundle_mode)."""
        device_id = self._make_device_id(label, serial, mac)

        for band, value in powers.items():
            addr = f"/neiry/{device_id}/{band}"
            self.td_client.send_message(addr, float(value))
            if not self.bundle_mode:
                self.gateway_client.send_message(addr, float(value))

    def send_quality(self, label: str, serial: str, mac: str, qualities: Dict[str, str]):
        """Send quality scores to TD (always) and Gateway (if not bundle_mode)."""
        device_id = self._make_device_id(label, serial, mac)

        for channel, quality in qualities.items():
            addr = f"/neiry/{device_id}/quality/{channel}"
            code = {"good": 2, "fair": 1, "bad": 0}.get(quality, -1)
            self.td_client.send_message(addr, code)
            if not self.bundle_mode:
                self.gateway_client.send_message(addr, code)

    def send_status(
        self,
        label: str,
        serial: str,
        mac: str,
        connected: bool = False,
        streaming: bool = False,
        battery: float = None,
        packet_loss: float = None,
    ):
        """Send device status to TD (always) and Gateway (if not bundle_mode)."""
        device_id = self._make_device_id(label, serial, mac)

        items: List[Tuple[str, float]] = [
            (f"/neiry/status/{device_id}/connected", 1.0 if connected else 0.0),
            (f"/neiry/status/{device_id}/streaming", 1.0 if streaming else 0.0),
        ]
        if battery is not None:
            items.append((f"/neiry/status/{device_id}/battery", float(battery)))
        if packet_loss is not None:
            items.append((f"/neiry/status/{device_id}/packet_loss", float(packet_loss)))

        for addr, value in items:
            self.td_client.send_message(addr, value)
            if not self.bundle_mode:
                self.gateway_client.send_message(addr, value)

    def send_average_bandpower(self, all_powers: Dict[str, Dict[str, float]]):
        """Send average bandpower across all devices (TD + Gateway legacy)."""
        if not all_powers:
            return

        avg = {}
        for band in ["theta", "alpha", "beta", "gamma"]:
            values = [p.get(band, 0) for p in all_powers.values()]
            avg[band] = sum(values) / len(values) if values else 0

        for band, value in avg.items():
            self.td_client.send_message(f"/neiry/all/{band}", float(value))
            if not self.bundle_mode:
                self.gateway_client.send_message(f"/neiry/all/{band}", float(value))

    def send_bipolar_bandpower(
        self,
        label: str,
        serial: str,
        mac: str,
        derivation: str,
        powers: Dict[str, float],
    ):
        """Send bipolar bandpower (TD only — historical)."""
        device_id = self._make_device_id(label, serial, mac)
        for band, value in powers.items():
            addr = f"/neiry/{device_id}/bipolar/{derivation}/{band}"
            self.td_client.send_message(addr, float(value))

    # ------------------------------------------------------------------
    # Bundle API for Gateway (G0).
    # ------------------------------------------------------------------

    def send_frame_to_gateway(
        self,
        device_frames: Iterable[dict],
        sync_pairs: Optional[Iterable[dict]] = None,
        average_bandpower: Optional[Dict[str, float]] = None,
    ) -> int:
        """Send one OSC bundle with the full frame snapshot to Gateway.

        ``device_frames`` items shape::

            {
                "label": str, "serial": str, "mac": str,
                "bandpower": {"theta": float, "alpha": float, "beta": float, "gamma": float} | None,
                "quality":   {"O1": "good"|"fair"|"bad", ...} | None,
                "status":    {"connected": bool, "streaming": bool,
                              "battery": float | None, "packet_loss": float | None} | None,
            }

        ``sync_pairs`` items shape::

            {"pair": "id1_id2", "metric": "plv", "band": "alpha", "value": 0.42}

        Returns the number of OSC messages packed in the bundle (for diagnostics).
        """
        if not self.bundle_mode:
            # In legacy mode the per-message senders above already wrote to Gateway.
            return 0

        if self.compact_gateway:
            return self._send_compact_gateway_json(
                device_frames, sync_pairs, average_bandpower
            )

        # Build a flat list of (address, value) pairs first; emit them across
        # one or more bundles so each bundle stays under MAX_BUNDLE_BYTES.
        items: List[Tuple[str, object]] = []

        for entry in device_frames:
            label = entry.get("label", "")
            serial = entry.get("serial", "")
            mac = entry.get("mac", "")
            device_id = self._make_device_id(label, serial, mac)

            powers = entry.get("bandpower") or {}
            for band, value in powers.items():
                items.append((f"/neiry/{device_id}/{band}", float(value)))

            qualities = entry.get("quality") or {}
            for channel, quality in qualities.items():
                code = {"good": 2, "fair": 1, "bad": 0}.get(quality, -1)
                items.append((f"/neiry/{device_id}/quality/{channel}", int(code)))

            status = entry.get("status") or {}
            if "connected" in status:
                items.append((
                    f"/neiry/status/{device_id}/connected",
                    1.0 if status["connected"] else 0.0,
                ))
            if "streaming" in status:
                items.append((
                    f"/neiry/status/{device_id}/streaming",
                    1.0 if status["streaming"] else 0.0,
                ))
            battery = status.get("battery")
            if battery is not None:
                items.append((f"/neiry/status/{device_id}/battery", float(battery)))
            packet_loss = status.get("packet_loss")
            if packet_loss is not None:
                items.append((f"/neiry/status/{device_id}/packet_loss", float(packet_loss)))

        if sync_pairs:
            for sp in sync_pairs:
                pair = sp.get("pair") or sp.get("pair_key")
                metric = sp.get("metric")
                band = sp.get("band")
                value = sp.get("value")
                if pair is None or metric is None or band is None or value is None:
                    continue
                items.append((f"/neiry/sync/{pair}/{metric}/{band}", float(value)))

        if average_bandpower:
            for band, value in average_bandpower.items():
                items.append((f"/neiry/all/{band}", float(value)))

        if not items:
            return 0

        return self._send_items_as_bundles(items)

    def _send_compact_gateway_json(
        self,
        device_frames: Iterable[dict],
        sync_pairs: Optional[Iterable[dict]] = None,
        average_bandpower: Optional[Dict[str, float]] = None,
    ) -> int:
        """G-B: one OSC string message with JSON snapshot for Gateway (low packet size)."""
        rows: List[dict] = []
        for entry in device_frames:
            mac = (entry.get("mac") or "").strip().lower()
            if not mac:
                continue
            bp = entry.get("bandpower") or {}
            st = entry.get("status") or {}
            row: Dict[str, object] = {
                "id": mac,
                "theta": float(bp.get("theta", 0) or 0),
                "alpha": float(bp.get("alpha", 0) or 0),
                "beta": float(bp.get("beta", 0) or 0),
                "gamma": float(bp.get("gamma", 0) or 0),
                "c": 1.0 if st.get("connected") else 0.0,
                "y": 1.0 if st.get("streaming") else 0.0,
            }
            battery = st.get("battery")
            if battery is not None:
                row["bat"] = float(battery)
            rows.append(row)

        payload: Dict[str, object] = {
            "v": 1,
            "ts": int(time.time() * 1000),
            "devices": rows,
        }

        if average_bandpower:
            payload["avg"] = {k: float(v) for k, v in average_bandpower.items()}

        if sync_pairs:
            sync_out: List[dict] = []
            for sp in sync_pairs:
                pair = sp.get("pair") or sp.get("pair_key")
                metric = sp.get("metric")
                band = sp.get("band")
                value = sp.get("value")
                if pair is None or metric is None or band is None or value is None:
                    continue
                sync_out.append(
                    {"p": str(pair), "m": str(metric), "b": str(band), "v": float(value)}
                )
            if sync_out:
                payload["sync"] = sync_out

        blob = json.dumps(payload, separators=(",", ":"))
        self.gateway_client.send_message("/neiry/compact/v1", blob)
        return 1

    def _send_items_as_bundles(self, items: Iterable[Tuple[str, object]]) -> int:
        """Pack ``(address, value)`` pairs into one or more MTU-sized bundles."""
        BUNDLE_HEADER = 16  # "#bundle\\0" + 8-byte timetag
        ELEMENT_HEADER = 4  # int32 size prefix per element
        sent = 0
        builder = osc_bundle_builder.OscBundleBuilder(osc_bundle_builder.IMMEDIATELY)
        size = BUNDLE_HEADER

        def flush() -> None:
            nonlocal builder, size
            bundle = builder.build()
            self.gateway_udp.send(bundle)
            builder = osc_bundle_builder.OscBundleBuilder(osc_bundle_builder.IMMEDIATELY)
            size = BUNDLE_HEADER

        for addr, value in items:
            msg_builder = osc_message_builder.OscMessageBuilder(address=addr)
            msg_builder.add_arg(value)
            msg = msg_builder.build()
            msg_size = len(msg.dgram)
            projected = size + ELEMENT_HEADER + msg_size

            if projected > MAX_BUNDLE_BYTES and size > BUNDLE_HEADER:
                # Current bundle would overflow MTU — flush it first.
                flush()
                projected = BUNDLE_HEADER + ELEMENT_HEADER + msg_size

            builder.add_content(msg)
            size = projected
            sent += 1

        if size > BUNDLE_HEADER:
            flush()

        return sent

    def send_json_to_gateway(self, address: str, payload: Dict[str, object]) -> None:
        """G-D D-4: one OSC string message with minified JSON for Gateway v3 contracts."""
        blob = json.dumps(payload, separators=(",", ":"))
        self.gateway_client.send_message(address, blob)
