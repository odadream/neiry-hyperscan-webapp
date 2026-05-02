"""
SDK EEG Recorder — records raw/processed EEG from Capsule SDK to CSV.

Usage:
    python sdk-eeg-recorder.py --duration 30 --out sdk_eeg_30s.csv
    python sdk-eeg-recorder.py --duration 120 --out sdk_eeg_120s.csv --bipolar

Environment:
    CAPSULE_DLL — path to CapsuleClient.dll (auto-detected)
    EEG_DEVICE_TYPE — Band, Noise, SinWave, BrainBit, Any, Buds, Headphones, Impulse
"""
import argparse
import csv
import os
import sys
import threading
import time
from collections import deque
from pathlib import Path

# Add CapsuleClientPython to path
capsule_dir = Path("D:/YandexDisk/_ODA2/Software/LAB Neiry/Capsule v2.0.40/CapsuleAPI/Windows/Capsule Python/CapsuleClientPython")
if str(capsule_dir) not in sys.path:
    sys.path.insert(0, str(capsule_dir))

from Capsule import Capsule
from Device import Device, Device_Connection_Status
from DeviceLocator import DeviceLocator
from DeviceType import DeviceType
from EEGTimedData import EEGTimedData

# --- globals ---
_device: Device | None = None
_connected = threading.Event()
_list_ok = threading.Event()
_eeg_queue: deque = deque()
_eeg_lock = threading.Lock()
_eeg_stats = {"pkts": 0, "samples": 0, "start_ts": 0.0}
_target_serial: str | None = None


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
    # Select by target serial if specified
    di = None
    if _target_serial:
        for d in info:
            if d.get_serial() == _target_serial:
                di = d
                print(f"[SDK] Found target serial: {_target_serial}")
                break
    if di is None:
        di = info[0]
        if _target_serial:
            print(f"[SDK] Target serial {_target_serial} not found, using first available")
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


def on_eeg(device, eeg: EEGTimedData):
    n = eeg.get_samples_count()
    c = eeg.get_channels_count()
    if n == 0 or c == 0:
        return

    rows = []
    for si in range(n):
        ts_ms = eeg.get_timestamp(si)
        row = [ts_ms]
        for chi in range(c):
            row.append(eeg.get_raw_value(chi, si))
        for chi in range(c):
            row.append(eeg.get_processed_value(chi, si))
        rows.append(row)

    with _eeg_lock:
        _eeg_queue.extend(rows)
        _eeg_stats["pkts"] += 1
        _eeg_stats["samples"] += n * c


def wait_event(evt, locator, name, timeout_sec):
    t0 = time.time()
    while not evt.is_set():
        locator.update()
        time.sleep(0.01)
        if time.time() - t0 > timeout_sec:
            print(f"[SDK] Timeout waiting for {name}")
            return False
    return True


def run_recorder(duration_sec: int, out_path: str, bipolar: bool) -> None:
    global _device
    dll_path = _find_dll()
    capsule = Capsule(dll_path)
    print(f"[SDK] Capsule version: {capsule.get_version()}")

    device_type = _env_device_type()
    print(f"[SDK] Starting recorder: type={device_type}, bipolar={bipolar}, duration={duration_sec}s")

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
    _device.set_on_eeg(on_eeg)

    print("[SDK] Connecting...")
    _device.connect(bipolarChannels=bipolar)
    if not wait_event(_connected, locator, "connection", 30.0):
        raise RuntimeError("Connection timeout")

    names = _device.get_channel_names()
    ch_names = [names.get_name_by_index(i) for i in range(len(names))]
    sr = float(_device.get_eeg_sample_rate())
    if sr <= 1.0:
        sr = 250.0
    print(f"[SDK] Connected. Channels: {ch_names}, SR={sr}Hz")

    # Build header: timestamp, raw_ch1..N, proc_ch1..N
    header = ["timestamp_ms"] + [f"raw_{n}" for n in ch_names] + [f"proc_{n}" for n in ch_names]

    _device.start()
    print(f"[SDK] Recording started -> {out_path}")
    _eeg_stats["start_ts"] = time.time()

    with open(out_path, "w", newline="", encoding="utf-8") as f:
        writer = csv.writer(f)
        writer.writerow(header)

        t0 = time.time()
        last_flush = t0
        while time.time() - t0 < duration_sec:
            locator.update()

            rows = []
            with _eeg_lock:
                while _eeg_queue:
                    rows.append(_eeg_queue.popleft())

            for row in rows:
                writer.writerow(row)

            if time.time() - last_flush > 1.0:
                f.flush()
                last_flush = time.time()
                elapsed = time.time() - t0
                print(f"  {elapsed:.1f}s  pkts={_eeg_stats['pkts']}  samples={_eeg_stats['samples']}")

            time.sleep(0.01)

    # Final flush
    with open(out_path, "a", newline="", encoding="utf-8") as f:
        writer = csv.writer(f)
        rows = []
        with _eeg_lock:
            while _eeg_queue:
                rows.append(_eeg_queue.popleft())
        for row in rows:
            writer.writerow(row)

    _device.stop()
    _device.disconnect()

    elapsed = time.time() - _eeg_stats["start_ts"]
    expected = int(elapsed * sr * len(ch_names))
    actual = _eeg_stats["samples"]
    print(f"[SDK] Done. Duration={elapsed:.1f}s, Samples={actual}, Expected~{expected}, Loss~{max(0, expected-actual)/max(1,expected)*100:.2f}%")
    print(f"[SDK] Saved to {out_path}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Record EEG from Capsule SDK to CSV")
    parser.add_argument("--duration", type=int, default=30, help="Recording duration in seconds (default: 30)")
    parser.add_argument("--out", type=str, default="sdk_eeg.csv", help="Output CSV path (default: sdk_eeg.csv)")
    parser.add_argument("--bipolar", action="store_true", help="Use bipolar channels (default: monopolar)")
    parser.add_argument("--serial", type=str, default=None, help="Target device serial number (default: first found)")
    args = parser.parse_args()

    if args.serial:
        _target_serial = args.serial
    run_recorder(args.duration, args.out, args.bipolar)
