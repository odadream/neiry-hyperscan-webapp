"""Simple OSC sniffer for testing DSP Engine output."""
import sys
from pythonosc.dispatcher import Dispatcher
from pythonosc.osc_server import BlockingOSCUDPServer


received = {}
count = 0


def handler(addr, *args):
    global count
    count += 1
    received[addr] = received.get(addr, 0) + 1
    if count <= 50 or count % 100 == 0:
        print(f"[OSC] {addr}: {args}")


def main():
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 7002
    
    dispatcher = Dispatcher()
    dispatcher.map("/neiry/*", handler)
    dispatcher.map("/neiry/status/*", handler)
    
    server = BlockingOSCUDPServer(("127.0.0.1", port), dispatcher)
    print(f"[Sniffer] Listening on UDP port {port}...")
    print("[Sniffer] Press Ctrl+C to stop.")
    
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print(f"\n[Sniffer] Received {count} messages total.")
        print("[Sniffer] Address counts:")
        for addr, cnt in sorted(received.items(), key=lambda x: -x[1])[:20]:
            print(f"  {addr}: {cnt}")


if __name__ == "__main__":
    main()
