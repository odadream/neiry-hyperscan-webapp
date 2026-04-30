import serial, time

ser = serial.Serial('COM4', 115200, timeout=1)
time.sleep(1)
ser.write(b'{"id":"clr","type":"bond.clear"}\n')
time.sleep(1)
ser.write(b'{"id":"disc","type":"device.disconnect"}\n')
time.sleep(1)
ser.write(b'{"id":"stop","type":"scan.stop"}\n')
time.sleep(1)
for _ in range(15):
    line = ser.readline()
    if line:
        print(line.decode().strip())
ser.close()
print("Done")
