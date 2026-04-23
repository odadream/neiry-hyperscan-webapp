import bleak
import inspect
print("Methods:", list(bleak.BleakClient.__dict__.keys()))
print("Source:", inspect.getsourcefile(bleak.BleakClient))
