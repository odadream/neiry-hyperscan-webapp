import serial
import time

ser = serial.Serial('COM4', 921600, timeout=15, dsrdtr=False, rtscts=False)
ser.dtr = True
print(f"Opened {ser.port} DTR={ser.dtr}")

stale = ser.read_all()
if stale:
    print(f"Stale: {stale!r}")

# send connect for known device
mac = "c0:33:3e:e4:e5:1c"
cmd = f'{{"id":"1","type":"device.connect","deviceMac":"{mac}"}}\n'.encode()
ser.write(cmd)
ser.flush()
print(f"Sent: {cmd!r}")

# collect for 12 seconds
t0 = time.time()
buf = b''
while time.time() - t0 < 12:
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
