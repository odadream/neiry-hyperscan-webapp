#!/usr/bin/env python3
"""TCP-to-serial relay for ESP32-C5 USB Serial/JTAG on Windows.

Node.js serialport v13 has issues reading from this device, but Python
pyserial works. This relay bridges the gap.

Usage:
    python serial-relay.py COM4 5555
"""
import sys
import serial
import socket
import threading


def main():
    if len(sys.argv) < 2:
        print("Usage: python serial-relay.py <COM_PORT> [TCP_PORT=5555]", file=sys.stderr)
        sys.exit(1)

    com_port = sys.argv[1]
    tcp_port = int(sys.argv[2]) if len(sys.argv) > 2 else 5555

    print(f"[relay] Opening {com_port}...", file=sys.stderr)
    ser = serial.Serial(com_port, 921600, timeout=0.01)
    ser.dtr = False
    ser.rts = False
    print(f"[relay] {com_port} opened, DTR=False, RTS=False", file=sys.stderr)

    server = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    server.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    try:
        server.bind(("127.0.0.1", tcp_port))
    except OSError as exc:
        print(
            f"[relay] TCP bind 127.0.0.1:{tcp_port} failed ({exc}). "
            "Pick another TCP port or stop the conflicting listener.",
            file=sys.stderr,
        )
        sys.exit(1)
    server.listen(1)
    print(f"[relay] Listening on 127.0.0.1:{tcp_port}", file=sys.stderr)

    while True:
        conn, addr = server.accept()
        print(f"[relay] Client connected from {addr}", file=sys.stderr)
        handle_client(conn, ser)
        print("[relay] Client disconnected, waiting for new connection...", file=sys.stderr)


def handle_client(conn: socket.socket, ser: serial.Serial):
    stop_event = threading.Event()

    def serial_to_socket():
        try:
            while not stop_event.is_set():
                data = ser.read(4096)
                if data:
                    conn.sendall(data)
        except (ConnectionResetError, BrokenPipeError, OSError):
            pass
        finally:
            stop_event.set()

    def socket_to_serial():
        try:
            while not stop_event.is_set():
                data = conn.recv(4096)
                if not data:
                    break
                ser.write(data)
                ser.flush()
        except (ConnectionResetError, BrokenPipeError, OSError):
            pass
        finally:
            stop_event.set()

    t1 = threading.Thread(target=serial_to_socket, daemon=True)
    t2 = threading.Thread(target=socket_to_serial, daemon=True)
    t1.start()
    t2.start()
    t2.join()  # Wait for socket read to finish (client closed)
    stop_event.set()
    t1.join(timeout=1.0)
    conn.close()


if __name__ == "__main__":
    main()
