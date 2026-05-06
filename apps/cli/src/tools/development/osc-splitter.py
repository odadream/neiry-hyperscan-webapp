#!/usr/bin/env python3
"""
osc-splitter.py  —  UDP OSC message splitter / forwarder.

Receives OSC messages on a single UDP port and forwards them
unchanged to multiple destination ports/hosts.

This allows multiple consumers (e.g. osc-bridge.py for the web
visualizer AND TouchDesigner OSC In CHOP) to receive the same
OSC data stream simultaneously.

Usage:
    python osc-splitter.py
    python osc-splitter.py --listen-port 7002 --forward 127.0.0.1:7000 127.0.0.1:7003
    python osc-splitter.py --listen-port 7002 --forward 127.0.0.1:7000 --forward 192.168.1.50:7002

Typical setup for bridge + TouchDesigner:
    # 1. Start the splitter (listens on 7002)
    python osc-splitter.py --listen-port 7002 --forward 127.0.0.1:7000 127.0.0.1:7003

    # 2. Send bandpower to the splitter
    python lsl-bandpower-osc.py --osc-port 7002

    # 3. osc-bridge receives from splitter on 7000
    python osc-bridge.py --osc-port 7000 --ws-port 8080

    # 4. TouchDesigner OSC In CHOP listens on 7003
"""

from __future__ import annotations

import argparse
import socket
import sys
import time
from typing import List, Tuple


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

def parse_forward_addr(s: str) -> Tuple[str, int]:
    """Parse 'host:port' or 'port' (defaults to 127.0.0.1)."""
    if ":" in s:
        host, port_str = s.rsplit(":", 1)
        return host, int(port_str)
    return "127.0.0.1", int(s)


# ---------------------------------------------------------------------------
# Splitter
# ---------------------------------------------------------------------------

class OSCSplitter:
    """
    UDP OSC forwarder.

    Binds one local UDP port, receives raw OSC packets, and forwards
    them verbatim to every configured destination.
    """

    def __init__(
        self,
        listen_host: str = "0.0.0.0",
        listen_port: int = 7002,
        forwards: List[Tuple[str, int]] | None = None,
    ):
        self.listen_host = listen_host
        self.listen_port = listen_port
        self.forwards = forwards or []

        # Stats
        self.packets_received = 0
        self.packets_forwarded = 0
        self.bytes_received = 0
        self.start_time = time.time()

        # Socket
        self.sock: socket.socket | None = None

    def start(self) -> None:
        """Bind the listening socket and enter the receive loop."""
        self.sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        self.sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        # Windows quirk: sending UDP to an unreachable destination may trigger
        # WSAECONNRESET (WinError 10054) on subsequent recvfrom() calls.
        # When the splitter forwards to a port that is not currently bound, this
        # would crash the loop. Disable the behaviour (best-effort).
        if sys.platform.startswith("win"):
            try:
                # https://learn.microsoft.com/windows/win32/winsock/winsock-ioctls
                SIO_UDP_CONNRESET = 0x9800000C
                self.sock.ioctl(SIO_UDP_CONNRESET, False)
            except Exception:
                pass
        self.sock.bind((self.listen_host, self.listen_port))

        print("=" * 55)
        print("  OSC Splitter — UDP forwarder for Neiry OSC streams")
        print("=" * 55)
        print(f"  Listening:  udp://{self.listen_host}:{self.listen_port}")
        print(f"  Forwards ({len(self.forwards)}):")
        for host, port in self.forwards:
            print(f"    → udp://{host}:{port}")
        print("=" * 55)
        print("  Press Ctrl+C to stop.\n")

        try:
            while True:
                try:
                    data, addr = self.sock.recvfrom(65535)
                except ConnectionResetError:
                    # Windows can raise WSAECONNRESET (WinError 10054) on UDP recvfrom()
                    # when an ICMP port unreachable is received (e.g., one forward target
                    # is not bound). Treat it as a dropped packet and continue.
                    continue
                self._on_packet(data, addr)
        except KeyboardInterrupt:
            print("\n[STOP] Interrupted by user.")
        finally:
            self.sock.close()
            self._print_stats()

    def _on_packet(self, data: bytes, from_addr: Tuple[str, int]) -> None:
        """Forward a received packet to all destinations."""
        self.packets_received += 1
        self.bytes_received += len(data)

        for host, port in self.forwards:
            try:
                self.sock.sendto(data, (host, port))
                self.packets_forwarded += 1
            except OSError as e:
                print(f"[WARN] Failed to forward to {host}:{port}: {e}")

    def _print_stats(self) -> None:
        """Print session statistics."""
        elapsed = time.time() - self.start_time
        print("\n" + "=" * 55)
        print("  Session stats")
        print("=" * 55)
        print(f"  Duration:      {elapsed:.1f} s")
        print(f"  Packets recv:  {self.packets_received}")
        print(f"  Packets sent:  {self.packets_forwarded}")
        print(f"  Bytes recv:    {self.bytes_received}")
        if elapsed > 0:
            print(f"  Rate:          {self.packets_received / elapsed:.1f} pkt/s")
        print("=" * 55)


# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------

def main() -> int:
    parser = argparse.ArgumentParser(
        description="OSC UDP splitter — forward OSC messages to multiple destinations",
    )
    parser.add_argument(
        "--listen-host",
        default="0.0.0.0",
        help="Host to listen on (default: 0.0.0.0)",
    )
    parser.add_argument(
        "--listen-port",
        type=int,
        default=7002,
        help="UDP port to listen on (default: 7002)",
    )
    parser.add_argument(
        "--forward",
        nargs="+",
        default=["127.0.0.1:7000", "127.0.0.1:7003"],
        help="Destination addresses as host:port (default: 127.0.0.1:7000 127.0.0.1:7003)",
    )
    args = parser.parse_args()

    forwards = [parse_forward_addr(a) for a in args.forward]

    if not forwards:
        print("[ERROR] No forward destinations specified.")
        return 1

    splitter = OSCSplitter(
        listen_host=args.listen_host,
        listen_port=args.listen_port,
        forwards=forwards,
    )
    splitter.start()
    return 0


if __name__ == "__main__":
    sys.exit(main())
