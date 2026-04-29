import serial
import time
import json

ser = serial.Serial('COM4', 921600, timeout=25, dsrdtr=False, rtscts=False)
ser.dtr = True
print(f"Opened {ser.port}")

stale = ser.read_all()
if stale:
    print(f"Stale: {stale!r}")

def send_cmd(cmd):
    payload = (json.dumps(cmd) + '\n').encode()
    ser.write(payload)
    ser.flush()
    print(f"TX: {payload!r}")

def read_events(timeout_sec):
    t0 = time.time()
    buf = b''
    events = []
    while time.time() - t0 < timeout_sec:
        chunk = ser.read_all()
        if chunk:
            buf += chunk
        while b'\n' in buf:
            idx = buf.index(b'\n')
            line = buf[:idx]
            buf = buf[idx+1:]
            s = line.decode('utf-8', errors='replace').strip()
            if not s:
                continue
            try:
                ev = json.loads(s)
                events.append(ev)
                print(f"RX: {s[:200]}")
            except json.JSONDecodeError:
                print(f"RAW: {s[:200]}")
        time.sleep(0.05)
    return events

# 1. scan.start
send_cmd({"id": "1", "type": "scan.start"})
read_events(2)

# 2. device.connect
mac = "c0:33:3e:e4:e5:1c"
send_cmd({"id": "2", "type": "device.connect", "deviceMac": mac})
events = read_events(12)

connected = any(ev.get("type") == "device.connected" and ev.get("deviceMac") == mac for ev in events)
if not connected:
    print("ERROR: device.connected not received")
    ser.close()
    exit(1)

# 3. Wait for services-ready, then immediately send stream.start
services_ready = False
for ev in events:
    if ev.get("type") == "diag.state" and ev.get("payload", {}).get("state") == "services-ready":
        services_ready = True
        break

if not services_ready:
    # wait a bit more for services-ready
    events = read_events(5)
    for ev in events:
        if ev.get("type") == "diag.state" and ev.get("payload", {}).get("state") == "services-ready":
            services_ready = True
            break

if not services_ready:
    print("ERROR: services-ready not received")
    ser.close()
    exit(1)

print("Sending stream.start immediately after services-ready...")
send_cmd({"id": "3", "type": "stream.start", "deviceMac": mac})
events = read_events(8)

packets = [ev for ev in events if ev.get("type") == "stream.packet"]
print(f"\n=== Received {len(packets)} stream.packet events ===")

# stop
send_cmd({"id": "4", "type": "stream.stop", "deviceMac": mac})
send_cmd({"id": "5", "type": "device.disconnect", "deviceMac": mac})
read_events(2)

ser.close()
print("Done")
