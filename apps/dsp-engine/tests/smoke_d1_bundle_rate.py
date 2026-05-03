"""D1 smoke test — measure DSP -> Gateway OSC bundle rate on UDP port.

DSP Engine (apps/dsp-engine/src/main.py) packs a single OSC bundle per
frame and ships it to ``OSCSender.gateway_udp`` at ``frame_rate_hz``
(default 30 Hz). The Gateway is the canonical consumer; this smoke test
acts as a passive sniffer:

- bind a UDP socket on the Gateway port (default 7000),
- count datagrams that start with ``#bundle\\x00``,
- run for ``--duration`` seconds,
- exit 0 if observed rate >= ``--min-rate``, else exit 1.

The DSP must already be running and configured to send to this port.
For a real Gateway (port 7000) you cannot bind concurrently — run the
gate in mock mode without Gateway, or point DSP at a free debug port
(e.g. 17000) and pass ``--port 17000`` here.

Usage::

    python apps/dsp-engine/tests/smoke_d1_bundle_rate.py \\
        --port 7000 --duration 10 --min-rate 25
"""
from __future__ import annotations

import argparse
import socket
import sys
import time


def parse_args() -> argparse.Namespace:
    p = argparse.ArgumentParser(description=__doc__,
                                formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument('--host', type=str, default='127.0.0.1',
                   help='Bind host (default 127.0.0.1).')
    p.add_argument('--port', type=int, default=7000,
                   help='Bind UDP port (default 7000, the Gateway port).')
    p.add_argument('--duration', type=float, default=10.0,
                   help='Listen window in seconds (default 10).')
    p.add_argument('--min-rate', type=float, default=25.0,
                   help='Minimum acceptable bundles/sec (default 25; target 30).')
    p.add_argument('--warmup', type=float, default=1.0,
                   help='Discard first N seconds before measuring (default 1.0).')
    return p.parse_args()


def main() -> int:
    args = parse_args()

    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        sock.bind((args.host, args.port))
    except OSError as exc:
        print(f"[smoke_d1] FAIL: cannot bind {args.host}:{args.port}: {exc}")
        print("[smoke_d1]   the Gateway (or another consumer) likely owns this port.")
        return 2
    sock.settimeout(0.5)

    print(f"[smoke_d1] Listening on {args.host}:{args.port} for {args.duration}s "
          f"(warmup {args.warmup}s, min-rate {args.min_rate} Hz)...")

    bundle_count = 0
    non_bundle_count = 0
    total_bytes = 0
    sizes: list[int] = []

    start = time.monotonic()
    measure_start = start + args.warmup
    deadline = start + args.duration + args.warmup

    while time.monotonic() < deadline:
        try:
            data, _addr = sock.recvfrom(65535)
        except socket.timeout:
            continue
        now = time.monotonic()
        if now < measure_start:
            continue
        if data.startswith(b'#bundle\x00'):
            bundle_count += 1
            total_bytes += len(data)
            sizes.append(len(data))
        else:
            non_bundle_count += 1

    sock.close()

    rate = bundle_count / args.duration if args.duration > 0 else 0.0
    avg_size = total_bytes / bundle_count if bundle_count else 0.0
    max_size = max(sizes) if sizes else 0
    print(f"[smoke_d1] bundles={bundle_count}, non-bundles={non_bundle_count}, "
          f"rate={rate:.2f} Hz, avg_size={avg_size:.0f} B, max_size={max_size} B")

    if rate < args.min_rate:
        print(f"[smoke_d1] FAIL: rate {rate:.2f} Hz < min-rate {args.min_rate:.2f} Hz")
        return 1

    print(f"[smoke_d1] PASS: rate {rate:.2f} Hz >= {args.min_rate:.2f} Hz")
    return 0


if __name__ == "__main__":
    sys.exit(main())
