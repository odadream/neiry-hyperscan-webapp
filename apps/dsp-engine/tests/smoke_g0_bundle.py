"""G0 smoke test — verify OSC bundle assembly and on-the-wire shape.

Standalone, no external dependencies beyond ``pythonosc``:

- spins up a localhost UDP listener on a free port,
- routes :class:`OSCSender` ``gateway_udp`` to that port,
- builds one frame for 12 mock devices × bandpower + quality + status,
- asserts the wire datagram starts with ``#bundle\\x00`` and stays under
  the typical Ethernet MTU (so we will not get IP fragmentation under load),
- parses the bundle with :mod:`pythonosc.osc_bundle` and counts addresses.

Run::

    python apps/dsp-engine/tests/smoke_g0_bundle.py
"""
from __future__ import annotations

import socket
import sys
from pathlib import Path

# Make ``apps/dsp-engine/src`` importable when executed directly.
HERE = Path(__file__).resolve().parent
SRC = HERE.parent / "src"
sys.path.insert(0, str(SRC))

from osc_sender import OSCSender  # noqa: E402

from pythonosc import osc_bundle  # noqa: E402


def build_mock_frame(n_devices: int = 12) -> list[dict]:
    bands = {"theta": 1.0, "alpha": 2.0, "beta": 3.0, "gamma": 4.0}
    quality = {"O1": "good", "T3": "fair", "T4": "bad", "O2": "good"}
    frames = []
    for i in range(1, n_devices + 1):
        frames.append({
            "label": str(i),
            "serial": f"82{i:04d}",
            "mac": f"00:00:00:00:00:{i:02x}",
            "bandpower": bands,
            "quality": quality,
            "status": {"connected": True, "streaming": i % 2 == 0, "battery": 87.0},
        })
    return frames


def main() -> int:
    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    sock.bind(("127.0.0.1", 0))
    port = sock.getsockname()[1]
    sock.settimeout(2.0)

    sender = OSCSender(
        td_host="127.0.0.1",
        td_port=1,           # noop, no listener — TD writes are best-effort
        gateway_host="127.0.0.1",
        gateway_port=port,
        device_id_mode="label",
        bundle_mode=True,
    )

    frame = build_mock_frame(n_devices=12)
    sent_count = sender.send_frame_to_gateway(device_frames=frame)
    print(f"[smoke] OSCSender packed {sent_count} messages across one or more bundles")

    # Drain all datagrams (sender may emit several to stay under MTU).
    datagrams: list[bytes] = []
    try:
        while True:
            data, _ = sock.recvfrom(65535)
            datagrams.append(data)
    except socket.timeout:
        pass
    finally:
        sock.close()

    if not datagrams:
        print("[smoke] FAIL: did not receive any datagram within 2 s")
        return 1

    addrs: list[str] = []

    def walk(b: osc_bundle.OscBundle) -> None:
        for entry in b:
            if isinstance(entry, osc_bundle.OscBundle):
                walk(entry)
            else:
                addrs.append(entry.address)

    for idx, data in enumerate(datagrams):
        if not data.startswith(b"#bundle\x00"):
            print(
                f"[smoke] FAIL: datagram {idx} does not start with #bundle\\0 "
                f"(first 16 bytes: {data[:16]!r})"
            )
            return 1
        if len(data) > 1500:
            print(
                f"[smoke] FAIL: datagram {idx} size {len(data)} B exceeds MTU 1500 "
                "(MTU split is broken)"
            )
            return 1
        walk(osc_bundle.OscBundle(data))

    sizes = [len(d) for d in datagrams]
    print(
        f"[smoke] received {len(datagrams)} datagram(s), sizes={sizes} B, "
        f"parsed addresses: {len(addrs)}"
    )

    if len(addrs) != sent_count:
        print(
            f"[smoke] FAIL: parsed count {len(addrs)} != sender-reported count {sent_count}"
        )
        return 1

    expected_per_device = 4 + 4 + 3  # bandpower + quality + (connected/streaming/battery)
    expected_total = expected_per_device * 12
    if sent_count != expected_total:
        print(
            f"[smoke] FAIL: expected {expected_total} messages for 12 devices, got {sent_count}"
        )
        return 1

    sample_addrs = sorted(set(addrs))[:6]
    print(f"[smoke] sample addresses: {sample_addrs}")
    print("[smoke] PASS")
    return 0


if __name__ == "__main__":
    sys.exit(main())
