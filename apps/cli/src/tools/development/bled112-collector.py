#!/usr/bin/env python3
"""
BLED112 Quick Prototype — Direct BGAPI → LSL EEG Collector

⚠️  ABANDONED — BLED112 on Windows not viable for production
    See: docs/research/BLED112-windows-prototype.md

Known issue: discover_characteristics() and subscribe() hang indefinitely
with Neiry devices. BLED112 BGAPI firmware incompatible with Neiry GATT table.

Connects to Neiry headbands via BLED112 USB dongle (COM3) using pygatt BGAPI,
streams EEG data directly to Lab Streaming Layer (LSL).

Usage:
    python bled112-collector.py --scan
    python bled112-collector.py --connect fc:e3:27:df:34:61 --duration 300
    python bled112-collector.py --auto --max-devices 3 --duration 1800

This is a prototype to validate BLED112 stability vs Windows BLE stack.
"""

import argparse
import json
import sys
import time
import threading
from collections import defaultdict
from dataclasses import dataclass, field
from typing import Optional, Dict, List, Callable
from datetime import datetime

import pygatt
import pylsl

# Neiry BLE UUIDs (from neiry-ble-core)
NEIRY_SERVICE_UUID = "7e400001-b534-f393-68a9-e50e24dcca9e"
NEIRY_NOTIFY_UUID = "7e400003-b534-f393-68a9-e50e24dcca9e"
NEIRY_WRITE_UUID = "7e400002-b534-f393-68a9-e50e24dcca9e"
BATTERY_SERVICE_UUID = "0000180f-0000-1000-8000-00805f9b34fb"
BATTERY_CHAR_UUID = "00002a19-0000-1000-8000-00805f9b34fb"
DIS_SERVICE_UUID = "0000180a-0000-1000-8000-00805f9b34fb"

# EEG parsing constants (from neiry-ble-core Headband protocol)
EEG_CHANNELS = ["O1", "O2", "T3", "T4"]
EEG_SAMPLE_RATE = 250  # Hz

# Startup sequence for Neiry Headband (from neiry-ble-core makeStartupSequence)
STARTUP_COMMANDS = [
    bytes([0x7B, 0x01, 0x01, 0x7D]),  # Start signal
]

STOP_COMMANDS = [
    bytes([0x7B, 0x01, 0x00, 0x7D]),  # Stop signal
]


@dataclass
class DeviceState:
    """Tracks connection state for a single Neiry device."""
    mac: str
    name: str = ""
    connection_handle: Optional[int] = None
    is_connected: bool = False
    is_streaming: bool = False
    battery_level: Optional[int] = None
    packet_count: int = 0
    sample_count: int = 0
    last_packet_time: float = 0.0
    reconnect_count: int = 0
    error_count: int = 0
    lsl_outlet: Optional[pylsl.StreamOutlet] = None
    start_time: float = 0.0


class BLED112Collector:
    """
    Prototype EEG collector using BLED112 + pygatt BGAPI.
    Streams directly to LSL without TypeScript/Windows BLE stack.
    """

    def __init__(self, serial_port: str = "COM3", log_level: str = "info"):
        self.serial_port = serial_port
        self.adapter: Optional[pygatt.BGAPIBackend] = None
        self.devices: Dict[str, DeviceState] = {}
        self.lock = threading.RLock()
        self.running = False
        self.log_level = log_level
        self.stats_thread: Optional[threading.Thread] = None
        self._packet_times: List[float] = []
        self._packet_times_lock = threading.Lock()

    def _log(self, level: str, msg: str):
        if level == "debug" and self.log_level != "debug":
            return
        prefix = {"debug": "[D]", "info": "[I]", "warn": "[W]", "error": "[E]"}.get(level, "[?]")
        print(f"{prefix} {datetime.now().isoformat()} {msg}", flush=True)

    def start(self) -> bool:
        """Initialize BLED112 adapter."""
        self._log("info", f"Starting BLED112 on {self.serial_port}")
        try:
            self.adapter = pygatt.BGAPIBackend(serial_port=self.serial_port)
            self.adapter.start()
            self.running = True
            self._log("info", "BLED112 adapter started successfully")

            # Start stats reporter
            self.stats_thread = threading.Thread(target=self._stats_loop, daemon=True)
            self.stats_thread.start()

            return True
        except Exception as e:
            self._log("error", f"Failed to start BLED112: {e}")
            return False

    def stop(self):
        """Shutdown all connections and adapter."""
        self._log("info", "Stopping BLED112 collector")
        self.running = False

        with self.lock:
            for device in list(self.devices.values()):
                if device.is_connected:
                    self._disconnect_device(device)

        if self.adapter:
            try:
                self.adapter.stop()
            except Exception as e:
                self._log("warn", f"Error stopping adapter: {e}")
            self.adapter = None

        self._log("info", "BLED112 collector stopped")

    def scan(self, timeout: float = 10.0) -> List[Dict]:
        """Scan for BLE devices. Returns list of {address, name, rssi}."""
        if not self.adapter:
            self._log("error", "Adapter not started")
            return []

        self._log("info", f"Scanning for {timeout}s...")
        try:
            devices = self.adapter.scan(timeout=timeout)
            results = []
            for d in devices:
                results.append({
                    "address": d["address"],
                    "name": d.get("name", "Unknown"),
                    "rssi": d.get("rssi", 0),
                })
            self._log("info", f"Found {len(results)} devices")
            for r in results:
                self._log("debug", f"  {r['address']} - {r['name']} ({r['rssi']} dBm)")
            return results
        except Exception as e:
            self._log("error", f"Scan failed: {e}")
            return []

    def connect(self, mac: str, name: str = "") -> bool:
        """Connect to a Neiry device by MAC address."""
        if not self.adapter:
            self._log("error", "Adapter not started")
            return False

        with self.lock:
            if mac in self.devices and self.devices[mac].is_connected:
                self._log("warn", f"{mac} already connected")
                return True

        self._log("info", f"Connecting to {name or mac}...")
        try:
            # pygatt connect returns a BLEDevice object
            ble_device = self.adapter.connect(mac, address_type=pygatt.BLEAddressType.random, timeout=10)

            device = DeviceState(
                mac=mac,
                name=name or mac,
                is_connected=True,
                start_time=time.time(),
            )

            with self.lock:
                self.devices[mac] = device

            self._log("info", f"Connected to {device.name}")

            # Discover services to validate it's a Neiry device
            self._discover_and_validate(device, ble_device)

            return True

        except Exception as e:
            self._log("error", f"Failed to connect {mac}: {e}")
            with self.lock:
                if mac in self.devices:
                    self.devices[mac].error_count += 1
            return False

    def disconnect(self, mac: str) -> bool:
        """Disconnect a device."""
        with self.lock:
            device = self.devices.get(mac)
            if not device:
                return False

        self._disconnect_device(device)
        return True

    def start_streaming(self, mac: str) -> bool:
        """Start EEG streaming on a connected device."""
        with self.lock:
            device = self.devices.get(mac)
            if not device or not device.is_connected:
                self._log("error", f"{mac} not connected")
                return False

        self._log("info", f"Starting EEG stream for {device.name}")

        try:
            # Get the BLEDevice from pygatt
            ble_device = self._get_ble_device(mac)
            if not ble_device:
                self._log("error", f"Cannot find BLEDevice for {mac}")
                return False

            # Subscribe to notifications
            ble_device.subscribe(NEIRY_NOTIFY_UUID, callback=self._make_notify_handler(mac))

            # Send startup sequence
            for cmd in STARTUP_COMMANDS:
                ble_device.char_write(NEIRY_WRITE_UUID, cmd)
                time.sleep(0.1)

            # Create LSL outlet
            stream_name = f"Neiry-{device.name}"
            info = pylsl.StreamInfo(
                stream_name,
                "EEG",
                len(EEG_CHANNELS),
                EEG_SAMPLE_RATE,
                "float32",
                mac,
            )
            desc = info.desc()
            chns = desc.append_child("channels")
            for ch in EEG_CHANNELS:
                ch_el = chns.append_child("channel")
                ch_el.append_child_value("label", ch)
                ch_el.append_child_value("unit", "microvolts")
                ch_el.append_child_value("type", "EEG")
            desc.append_child_value("manufacturer", "Neiry")
            desc.append_child_value("model", device.name)
            desc.append_child_value("collector", "BLED112")

            outlet = pylsl.StreamOutlet(info)

            with self.lock:
                device.lsl_outlet = outlet
                device.is_streaming = True
                device.last_packet_time = time.time()

            self._log("info", f"Streaming started: {stream_name} ({len(EEG_CHANNELS)}ch @ {EEG_SAMPLE_RATE}Hz)")
            return True

        except Exception as e:
            self._log("error", f"Failed to start streaming {mac}: {e}")
            import traceback
            traceback.print_exc()
            return False

    def stop_streaming(self, mac: str) -> bool:
        """Stop EEG streaming."""
        with self.lock:
            device = self.devices.get(mac)
            if not device or not device.is_streaming:
                return False

        self._log("info", f"Stopping EEG stream for {device.name}")

        try:
            ble_device = self._get_ble_device(mac)
            if ble_device:
                # Send stop commands
                for cmd in STOP_COMMANDS:
                    ble_device.char_write(NEIRY_WRITE_UUID, cmd)
                    time.sleep(0.1)

                # Unsubscribe
                try:
                    ble_device.unsubscribe(NEIRY_NOTIFY_UUID)
                except Exception:
                    pass

            # Destroy LSL outlet
            with self.lock:
                device.lsl_outlet = None
                device.is_streaming = False

            self._log("info", f"Streaming stopped for {device.name}")
            return True

        except Exception as e:
            self._log("error", f"Error stopping stream {mac}: {e}")
            return False

    def get_stats(self) -> Dict:
        """Get collector statistics."""
        with self.lock:
            devices = list(self.devices.values())

        total_packets = sum(d.packet_count for d in devices)
        total_samples = sum(d.sample_count for d in devices)
        total_reconnects = sum(d.reconnect_count for d in devices)
        total_errors = sum(d.error_count for d in devices)

        # Calculate packet rate
        with self._packet_times_lock:
            recent_times = [t for t in self._packet_times if time.time() - t < 5.0]
            packet_rate = len(recent_times) / 5.0 if recent_times else 0
            self._packet_times = recent_times  # Trim old

        return {
            "running": self.running,
            "devices_connected": sum(1 for d in devices if d.is_connected),
            "devices_streaming": sum(1 for d in devices if d.is_streaming),
            "total_packets": total_packets,
            "total_samples": total_samples,
            "packet_rate_hz": round(packet_rate, 1),
            "total_reconnects": total_reconnects,
            "total_errors": total_errors,
            "device_details": [
                {
                    "mac": d.mac,
                    "name": d.name,
                    "connected": d.is_connected,
                    "streaming": d.is_streaming,
                    "packets": d.packet_count,
                    "samples": d.sample_count,
                    "battery": d.battery_level,
                    "uptime_sec": round(time.time() - d.start_time, 1) if d.start_time else 0,
                }
                for d in devices
            ],
        }

    # ─── Internal Methods ───────────────────────────────────────────────────

    def _get_ble_device(self, mac: str):
        """Get pygatt BLEDevice object for a MAC."""
        # pygatt stores connected devices internally
        if not self.adapter:
            return None
        # Access internal device cache
        for addr, device in self.adapter._connections.items():
            if addr.lower() == mac.lower():
                return device
        return None

    def _discover_and_validate(self, device: DeviceState, ble_device):
        """Discover services and validate Neiry protocol."""
        try:
            # Read battery
            try:
                battery_data = ble_device.char_read(BATTERY_CHAR_UUID)
                if battery_data:
                    device.battery_level = battery_data[0]
                    self._log("info", f"{device.name} battery: {device.battery_level}%")
            except Exception as e:
                self._log("debug", f"Battery read failed: {e}")

            # Discover services to validate
            services = ble_device.discover_characteristics()
            service_uuids = [s.uuid for s in services.values()]
            self._log("debug", f"{device.name} services: {service_uuids}")

        except Exception as e:
            self._log("warn", f"Discovery error for {device.name}: {e}")

    def _make_notify_handler(self, mac: str) -> Callable:
        """Create notification handler for a specific device."""
        def handler(handle, value_bytes):
            try:
                with self.lock:
                    device = self.devices.get(mac)
                    if not device:
                        return

                # Parse EEG data (Neiry Headband protocol)
                # Protocol: packets contain 4-channel EEG samples
                points = self._parse_eeg_data(value_bytes)

                if points:
                    with self.lock:
                        device.packet_count += 1
                        device.sample_count += len(points)
                        device.last_packet_time = time.time()

                    with self._packet_times_lock:
                        self._packet_times.append(time.time())

                    # Push to LSL
                    if device.lsl_outlet:
                        # Group by timestamp
                        samples_by_time = defaultdict(lambda: {ch: 0.0 for ch in EEG_CHANNELS})
                        for pt in points:
                            samples_by_time[pt["timestamp"]][pt["channel"]] = pt["value"]

                        for ts, samples in samples_by_time.items():
                            values = [samples[ch] for ch in EEG_CHANNELS]
                            device.lsl_outlet.push_sample(values, timestamp=ts)

            except Exception as e:
                self._log("error", f"Notify handler error for {mac}: {e}")
                with self.lock:
                    if mac in self.devices:
                        self.devices[mac].error_count += 1

        return handler

    def _parse_eeg_data(self, data: bytes) -> List[Dict]:
        """
        Parse Neiry EEG data packet.
        This is a simplified parser — full protocol may need refinement.
        """
        if len(data) < 4:
            return []

        points = []
        try:
            # Neiry Headband packet format (simplified):
            # Each packet contains multiple 20-byte frames with 4-channel samples
            # Frame structure depends on firmware version
            # This is a placeholder — actual parsing needs protocol documentation

            # For now, treat as raw bytes and extract if pattern known
            # TODO: Implement proper Neiry packet parsing based on firmware

            # Placeholder: create dummy points for testing structure
            # In production, replace with actual protocol parser
            timestamp = time.time()
            for i, ch in enumerate(EEG_CHANNELS):
                if len(data) > i * 3 + 2:
                    # Simple 24-bit signed integer extraction
                    raw = int.from_bytes(data[i*3:i*3+3], byteorder='little', signed=True)
                    # Convert to microvolts (scaling depends on Neiry specs)
                    uv = raw * 0.298  # Placeholder scaling factor
                    points.append({
                        "timestamp": timestamp,
                        "channel": ch,
                        "value": uv,
                    })

        except Exception as e:
            self._log("debug", f"Parse error: {e}, data={data.hex()}")

        return points

    def _disconnect_device(self, device: DeviceState):
        """Internal disconnect with cleanup."""
        self._log("info", f"Disconnecting {device.name}")

        if device.is_streaming:
            self.stop_streaming(device.mac)

        try:
            ble_device = self._get_ble_device(device.mac)
            if ble_device:
                ble_device.disconnect()
        except Exception as e:
            self._log("debug", f"Disconnect error: {e}")

        with self.lock:
            device.is_connected = False
            device.is_streaming = False
            device.lsl_outlet = None

    def _stats_loop(self):
        """Background thread: print stats every 10 seconds."""
        while self.running:
            time.sleep(10)
            if not self.running:
                break
            stats = self.get_stats()
            self._log("info", f"STATS: {stats['devices_streaming']}/{stats['devices_connected']} streaming, "
                      f"{stats['total_packets']} packets, {stats['packet_rate_hz']:.1f} pkt/s, "
                      f"{stats['total_reconnects']} reconnects, {stats['total_errors']} errors")


def run_scan(collector: BLED112Collector, timeout: float):
    """Scan mode."""
    if not collector.start():
        sys.exit(1)
    try:
        devices = collector.scan(timeout=timeout)
        print("\n=== Scan Results ===")
        for d in devices:
            marker = "✅ KNOWN" if d["address"] in [
                "fc:e3:27:df:34:61",
                "c0:33:3e:e4:e5:1c",
                "c1:ce:e2:e5:3b:a8",
                "c3:d3:02:0e:6a:a8",
            ] else ""
            print(f"  {d['address']} - {d['name']} ({d['rssi']} dBm) {marker}")
    finally:
        collector.stop()


def run_single(collector: BLED112Collector, mac: str, duration: int):
    """Single device test mode."""
    if not collector.start():
        sys.exit(1)

    try:
        # Scan first to get name
        devices = collector.scan(timeout=5)
        name = mac
        for d in devices:
            if d["address"].lower() == mac.lower():
                name = d["name"]
                break

        # Connect and stream
        if not collector.connect(mac, name):
            sys.exit(1)

        if not collector.start_streaming(mac):
            collector.disconnect(mac)
            sys.exit(1)

        print(f"\n=== Streaming from {name} for {duration}s ===")
        print("Press Ctrl+C to stop early\n")

        time.sleep(duration)

        # Final stats
        stats = collector.get_stats()
        print("\n=== Final Stats ===")
        print(json.dumps(stats, indent=2))

        collector.stop_streaming(mac)
        collector.disconnect(mac)

    except KeyboardInterrupt:
        print("\nInterrupted by user")
    finally:
        collector.stop()


def run_auto(collector: BLED112Collector, max_devices: int, duration: int):
    """Auto-connect multiple devices."""
    if not collector.start():
        sys.exit(1)

    try:
        # Scan for known devices
        print(f"\n=== Auto-connect up to {max_devices} devices ===")
        known_macs = {
            "fc:e3:27:df:34:61": "822058",
            "c0:33:3e:e4:e5:1c": "821654",
            "c1:ce:e2:e5:3b:a8": "822204",
            "c3:d3:02:0e:6a:a8": "820976",
        }

        devices = collector.scan(timeout=10)
        found = [d for d in devices if d["address"].lower() in {m.lower() for m in known_macs}]

        if not found:
            print("No known devices found!")
            return

        # Connect up to max_devices
        connected = []
        for d in found[:max_devices]:
            mac = d["address"]
            name = f"{d['name']} ({known_macs.get(mac.lower(), '?')})"
            if collector.connect(mac, name):
                connected.append(mac)
                time.sleep(1)

        # Start streaming on all
        for mac in connected:
            collector.start_streaming(mac)
            time.sleep(0.5)

        print(f"\n=== Streaming {len(connected)} device(s) for {duration}s ===")
        print("Press Ctrl+C to stop early\n")

        time.sleep(duration)

        # Final stats
        stats = collector.get_stats()
        print("\n=== Final Stats ===")
        print(json.dumps(stats, indent=2))

        # Cleanup
        for mac in connected:
            collector.stop_streaming(mac)
            collector.disconnect(mac)

    except KeyboardInterrupt:
        print("\nInterrupted by user")
    finally:
        collector.stop()


def main():
    parser = argparse.ArgumentParser(description="BLED112 EEG Collector Prototype")
    parser.add_argument("--scan", action="store_true", help="Scan for BLE devices")
    parser.add_argument("--connect", metavar="MAC", help="Connect to specific MAC")
    parser.add_argument("--auto", action="store_true", help="Auto-connect known devices")
    parser.add_argument("--max-devices", type=int, default=3, help="Max devices for auto mode")
    parser.add_argument("--duration", type=int, default=60, help="Collection duration in seconds")
    parser.add_argument("--port", default="COM3", help="BLED112 serial port")
    parser.add_argument("--verbose", action="store_true", help="Debug logging")
    args = parser.parse_args()

    log_level = "debug" if args.verbose else "info"
    collector = BLED112Collector(serial_port=args.port, log_level=log_level)

    if args.scan:
        run_scan(collector, timeout=10)
    elif args.connect:
        run_single(collector, args.connect, args.duration)
    elif args.auto:
        run_auto(collector, args.max_devices, args.duration)
    else:
        parser.print_help()
        print("\nExamples:")
        print("  python bled112-collector.py --scan")
        print("  python bled112-collector.py --connect fc:e3:27:df:34:61 --duration 300")
        print("  python bled112-collector.py --auto --max-devices 3 --duration 1800")


if __name__ == "__main__":
    main()
