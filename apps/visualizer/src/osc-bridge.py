#!/usr/bin/env python3
"""
osc-bridge.py  —  WebSocket bridge for OSC -> Browser visualizer.

Receives OSC messages from lsl-bandpower-osc.py (port 7000)
and lsl-intersync-osc.py (port 7001), forwards them to the
browser via WebSocket as JSON.

Usage:
    python osc-bridge.py

Then open apps/visualizer/index.html in a browser.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import sys

from pythonosc.udp_client import SimpleUDPClient
from pythonosc.dispatcher import Dispatcher
from pythonosc.osc_server import AsyncIOOSCUDPServer

# WebSocket
import websockets

# ---------------------------------------------------------------------------
# State
# ---------------------------------------------------------------------------

connected_clients: set = set()


# ---------------------------------------------------------------------------
# OSC Handlers
# ---------------------------------------------------------------------------

def make_handler(addr_prefix: str):
    """Factory for OSC handlers that forward to WebSocket clients."""
    def handler(addr: str, *args):
        msg = {"address": addr, "args": list(args)}
        payload = json.dumps(msg)
        # Broadcast to all connected WebSocket clients
        websockets.broadcast(connected_clients, payload)
    return handler


# ---------------------------------------------------------------------------
# WebSocket Server
# ---------------------------------------------------------------------------

async def ws_handler(websocket):
    """Handle WebSocket client connections."""
    connected_clients.add(websocket)
    print(f"[WS] Client connected. Total: {len(connected_clients)}")
    try:
        await websocket.wait_closed()
    finally:
        connected_clients.discard(websocket)
        print(f"[WS] Client disconnected. Total: {len(connected_clients)}")


async def start_ws_server(port: int):
    """Start WebSocket server."""
    print(f"[WS] Starting server on ws://localhost:{port}")
    async with websockets.serve(ws_handler, "localhost", port):
        await asyncio.Future()  # run forever


# ---------------------------------------------------------------------------
# OSC Server
# ---------------------------------------------------------------------------

async def start_osc_server(port: int):
    """Start OSC server."""
    dispatcher = Dispatcher()
    dispatcher.map("/neiry/*", make_handler("/neiry"))

    server = AsyncIOOSCUDPServer(("localhost", port), dispatcher, asyncio.get_event_loop())
    transport, protocol = await server.create_serve_endpoint()
    print(f"[OSC] Listening on udp://localhost:{port}")
    return transport


# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------

async def main():
    parser = argparse.ArgumentParser(description="OSC to WebSocket bridge")
    parser.add_argument("--osc-port", type=int, default=7002, help="OSC listen port (default: 7002)")
    parser.add_argument("--ws-port", type=int, default=8080, help="WebSocket port (default: 8080)")
    args = parser.parse_args()

    print("=" * 50)
    print("Neiry OSC -> WebSocket Bridge")
    print("=" * 50)
    print(f"OSC input:  udp://localhost:{args.osc_port}")
    print(f"WS output:  ws://localhost:{args.ws_port}")
    print("")
    print("Configure lsl-bandpower-osc.py to send to port 7002")
    print("Configure lsl-intersync-osc.py to send to port 7002")
    print("Open apps/visualizer/index.html in browser")
    print("=" * 50)

    osc_transport = await start_osc_server(args.osc_port)
    try:
        await start_ws_server(args.ws_port)
    finally:
        osc_transport.close()


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        print("\n[STOP] Bridge stopped.")
