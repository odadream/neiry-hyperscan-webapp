import serial
import time
import sys

ser = serial.Serial('COM4', 921600, timeout=12, dsrdtr=False, rtscts=False)
ser.dtr = True
print(f"Opened {ser.port} DTR={ser.dtr}")

# drain stale
stale = ser.read_all()
if stale:
    print(f"Stale: {stale!r}")

# send scan.start
cmd = b'{"id":"1","type":"scan.start"}\n'
ser.write(cmd)
ser.flush()
print(f"Sent: {cmd!r}")

# collect lines for 10 seconds
t0 = time.time()
buf = b''
while time.time() - t0 < 10:
    chunk = ser.read_all()
    if chunk:
        buf += chunk
    while b'\n' in buf:
        idx = buf.index(b'\n')
        line = buf[:idx]
        buf = buf[idx+1:]
        print(line.decode('utf-8', errors='replace').strip())
    time.sleep(0.05)

# also send ping at end
cmd = b'{"id":"2","type":"ping"}\n'
ser.write(cmd)
ser.flush()
time.sleep(0.3)
print(ser.read_all().decode('utf-8', errors='replace').strip())

ser.close()
print("Done")
