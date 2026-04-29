import serial
import time

ser = serial.Serial('COM4', 921600, timeout=8, dsrdtr=False, rtscts=False)
ser.dtr = True
print(f"Opened {ser.port}")

stale = ser.read_all()
if stale:
    print(f"Stale: {stale!r}")

# send ping
cmd = b'{"id":"1","type":"ping"}\n'
ser.write(cmd)
ser.flush()

t0 = time.time()
buf = b''
while time.time() - t0 < 7:
    chunk = ser.read_all()
    if chunk:
        buf += chunk
    while b'\n' in buf:
        idx = buf.index(b'\n')
        line = buf[:idx]
        buf = buf[idx+1:]
        print(line.decode('utf-8', errors='replace').strip())
    time.sleep(0.05)

ser.close()
print("Done")
