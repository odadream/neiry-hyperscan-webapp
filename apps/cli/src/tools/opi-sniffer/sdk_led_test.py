"""
SDK LED Test - Uses Capsule SDK DLL directly to turn on LED.
This script mimics the exact sequence that activates LED:
  Cardio_Create -> MEMS_Create -> Connect -> Start -> LED ON
"""
import sys
import os
import time
from ctypes import *

# SDK paths
DLL_PATH = r"D:\YandexDisk\_ODA2\Software\LAB Neiry\Capsule v2.0.40\CapsuleAPI\Windows\Lib\CapsuleClient.dll"

# Load DLL
capsule = cdll.LoadLibrary(DLL_PATH)

# Define callback types
ConnectionCallback = CFUNCTYPE(None, c_void_p, c_int32)
ModeCallback = CFUNCTYPE(None, c_void_p, c_int32)

# Global state
connected = False
current_mode = -1

def on_connection(device, status):
    global connected
    connected = (status == 1)
    print(f"  [EVENT] Connection: {'Connected' if connected else 'Disconnected'}")

def on_mode(device, mode):
    global current_mode
    current_mode = mode
    mode_names = {0:"Resistance", 1:"Signal", 2:"SignalAndResist", 3:"StartMEMS", 4:"StopMEMS", 5:"StartPPG", 6:"StopPPG"}
    print(f"  [EVENT] Mode: {mode_names.get(mode, f'Unknown({mode})')}")

# Store callbacks to prevent GC
_on_connection_cb = ConnectionCallback(on_connection)
_on_mode_cb = ModeCallback(on_mode)

def main():
    print("="*70)
    print("SDK LED Test - Using Capsule DLL directly")
    print("="*70)
    print(f"DLL: {DLL_PATH}")
    print()

    # Get version
    capsule.clCGet_Version.restype = c_char_p
    version = capsule.clCGet_Version()
    print(f"SDK Version: {version.decode() if version else 'unknown'}")

    # Create locator
    capsule.clCDeviceLocator_Create.argtypes = [c_char_p, c_void_p]
    capsule.clCDeviceLocator_Create.restype = c_void_p
    locator = capsule.clCDeviceLocator_Create(b".\\sdk_logs", None)
    print(f"Locator created: {locator}")

    # Discover devices
    print("\n[SCAN] Searching for devices...")
    devices_found = []
    
    DeviceListCallback = CFUNCTYPE(None, c_void_p, c_void_p, c_int32)
    
    def on_device_list(locator_ptr, devices_ptr, count):
        print(f"  Found {count} device(s)")
        # In real usage we'd parse the device list array
        devices_found.append(count)
    
    _on_device_list_cb = DeviceListCallback(on_device_list)
    capsule.clCDeviceLocator_SetOnDevicesListEvent(locator, _on_device_list_cb)
    capsule.clCDeviceLocator_RequestDevices(locator, 0, 15)  # Band=0, timeout=15
    
    time.sleep(5)
    
    if not devices_found or devices_found[0] == 0:
        print("No devices found. Make sure headband is ON and in pairing mode.")
        return
    
    # For simplicity, use hardcoded serial (or first found)
    # In practice we'd enumerate the device list
    serial = b"822058"  # Headband 822058
    
    print(f"\n[DEVICE] Using serial: {serial.decode()}")
    
    # Create device
    capsule.clCDevice_Create.argtypes = [c_void_p, c_char_p, c_void_p]
    capsule.clCDevice_Create.restype = c_void_p
    device = capsule.clCDevice_Create(locator, serial, None)
    print(f"Device created: {device}")
    
    # Set callbacks
    capsule.clCDevice_SetOnConnectionStatusChangedEvent(device, _on_connection_cb)
    capsule.clCDevice_SetOnModeChangedEvent(device, _on_mode_cb)
    
    # Create Cardio (THIS IS KEY FOR LED!)
    print("\n[KEY] Creating Cardio object...")
    capsule.clCCardio_Create.argtypes = [c_void_p]
    capsule.clCCardio_Create.restype = c_void_p
    cardio = capsule.clCCardio_Create(device)
    print(f"Cardio created: {cardio}")
    
    # Create MEMS
    print("[KEY] Creating MEMS object...")
    capsule.clCMEMS_Create.argtypes = [c_void_p]
    capsule.clCMEMS_Create.restype = c_void_p
    mems = capsule.clCMEMS_Create(device)
    print(f"MEMS created: {mems}")
    
    # Connect
    print("\n[CONNECT] Connecting to device...")
    capsule.clCDevice_Connect(device)
    
    # Wait for connection
    for i in range(30):
        time.sleep(0.5)
        if connected:
            break
    
    if not connected:
        print("Connection failed!")
        return
    
    print("Connected!")
    
    # Start (THIS TURNS ON LED!)
    print("\n[START] Starting device...")
    print("WATCH THE LED - it should turn ON now!")
    capsule.clCDevice_Start(device)
    
    # Wait and observe
    time.sleep(10)
    
    # Stop
    print("\n[STOP] Stopping device...")
    capsule.clCDevice_Stop(device)
    time.sleep(2)
    
    # Disconnect
    print("[DISCONNECT] Disconnecting...")
    capsule.clCDevice_Disconnect(device)
    time.sleep(2)
    
    print("\nDone!")

if __name__ == "__main__":
    main()
