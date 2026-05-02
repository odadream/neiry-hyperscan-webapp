"""
SDK Impedance Checker — quick resistance measurement via Capsule SDK.

Usage:
    python sdk-impedance-check.py --duration 10

Environment:
    CAPSULE_DLL — path to CapsuleClient.dll (auto-detected)
    EEG_DEVICE_TYPE — Band, Noise, SinWave, BrainBit, Any, Buds, Headphones, Impulse
"""
import argparse
import os
import sys
import threading
import time
from pathlib import Path

# Add CapsuleClientPython to path
capsule_dir = Path("D:/YandexDisk/_ODA2/Software/LAB Neiry/Capsule v2.0.40/CapsuleAPI/Windows/Capsule Python/CapsuleClientPython")
if str(capsule_dir) not in sys.path:
    sys.path.insert(0, str(capsule_dir))

from Capsule import Capsule
from Device import Device, Device_Connection_Status
from DeviceLocator import DeviceLocator
from DeviceType import DeviceType
from Resistances import Resistances

# --- globals ---
_device: Device | None = None
_connected = threading.Event()
_list_ok = threading.Event()
_resistances: list = []
_resist_lock = threading.Lock()


def _find_dll() -> str:
    env = os.environ.get("CAPSULE_DLL", "")
    if env and Path(env).exists():
        return env
    candidates = [
        capsule_dir / "CapsuleClient.dll",
        Path("CapsuleClient.dll"),
        Path(__file__).parent / "CapsuleClient.dll",
    ]
    for c in candidates:
        if c.exists():
            return str(c)
    raise FileNotFoundError("CapsuleClient.dll not found. Set CAPSULE_DLL env var.")


def _env_device_type() -> DeviceType:
    name = os.environ.get("EEG_DEVICE_TYPE", "").strip().upper()
    mapping = {
        "BAND": DeviceType.Band,
        "NOISE": DeviceType.Noise,
        "SINWAVE": DeviceType.SinWave,
        "BRAINBIT": DeviceType.BrainBit,
        "ANY": DeviceType.Any,
        "BUDS": DeviceType.Buds,
        "HEADPHONES": DeviceType.Headphones,
        "IMPULSE": DeviceType.Impulse,
    }
    return mapping.get(name, DeviceType.Band)


def on_device_list(locator, info, fail_reason):
    global _device
    count = len(info)
    print(f"[SDK] Scan callback: fail={fail_reason}, count={count}")
    if count == 0:
        _list_ok.set()
        return
    di = info[0]
    serial = di.get_serial()
    print(f"[SDK] Serial: {serial}")
    _device = Device(locator, serial, locator.get_lib())
    _list_ok.set()


def on_connection_status_changed(device, status):
    print(f"[SDK] Connection status: {status}")
    if int(status) == Device_Connection_Status.Device_ConnectionState_Connected:
        _connected.set()


def on_mode_changed(device, mode):
    print(f"[SDK] Mode switched: {mode}")


def on_resistances(device, res: Resistances):
    vals = []
    for i in range(len(res)):
        vals.append((res.get_channel_name(i), res.get_value(i)))
    with _resist_lock:
        _resistances.append(vals)


def wait_event(evt, locator, name, timeout_sec):
    t0 = time.time()
    while not evt.is_set():
        locator.update()
        time.sleep(0.01)
        if time.time() - t0 > timeout_sec:
            print(f"[SDK] Timeout waiting for {name}")
            return False
    return True


def run_check(duration_sec: int) -> None:
    global _device
    dll_path = _find_dll()
    capsule = Capsule(dll_path)
    print(f"[SDK] Capsule version: {capsule.get_version()}")

    device_type = _env_device_type()
    print(f"[SDK] Impedance check: type={device_type}, duration={duration_sec}s")

    log_dir = os.environ.get("EEG_LOG_DIR", "Logs")
    locator = DeviceLocator(log_dir, capsule.get_lib())
    locator.set_on_devices_list(on_device_list)

    print("[SDK] Scanning...")
    for attempt in range(3):
        locator.request_devices(device_type, 10)
        if wait_event(_list_ok, locator, "device list", 12.0):
            break
        print(f"[SDK] Retry scan ({attempt + 1}/3)...")
    else:
        raise RuntimeError("Device scan timeout")

    if _device is None:
        raise RuntimeError("No device found")

    _device.set_on_connection_status_changed(on_connection_status_changed)
    _device.set_on_mode_changed(on_mode_changed)
    _device.set_on_resistances(on_resistances)

    print("[SDK] Connecting...")
    _device.connect(bipolarChannels=False)
    if not wait_event(_connected, locator, "connection", 30.0):
        raise RuntimeError("Connection timeout")

    names = _device.get_channel_names()
    ch_names = [names.get_name_by_index(i) for i in range(len(names))]
    print(f"[SDK] Connected. Channels: {ch_names}")

    _device.start()
    print(f"[SDK] Started. Waiting {duration_sec}s for resistance data...")

    t0 = time.time()
    while time.time() - t0 < duration_sec:
        locator.update()
        time.sleep(0.01)

    # Calculate averages
    with _resist_lock:
        data = _resistances.copy()

    if not data:
        print("[SDK] WARNING: No resistance data received!")
        print("[SDK] Possible reasons: device not in resist mode, or callback not triggered.")
    else:
        print(f"[SDK] Received {len(data)} resistance packets")
        # Average per channel
        from collections import defaultdict
        sums = defaultdict(float)
        counts = defaultdict(int)
        for packet in data:
            for ch_name, val in packet:
                sums[ch_name] += val
                counts[ch_name] += 1
        print("\n=== IMPEDANCE RESULTS ===")
        for ch_name in ch_names:
            if counts[ch_name] > 0:
                avg = sums[ch_name] / counts[ch_name]
                status = "OK" if avg < 20000 else "HIGH" if avg < 50000 else "POOR"
                print(f"  {ch_name}: {avg:8.1f} Ohm  ({status})")
            else:
                print(f"  {ch_name}: No data")
        print()

    _device.stop()
    _device.disconnect()
    print("[SDK] Done.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Check impedance via Capsule SDK")
    parser.add_argument("--duration", type=int, default=10, help="Measurement duration in seconds (default: 10)")
    args = parser.parse_args()
    run_check(args.duration)
