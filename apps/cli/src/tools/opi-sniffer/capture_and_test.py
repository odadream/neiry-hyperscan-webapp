#!/usr/bin/env python3
"""
Capture BLE traffic with btmon while testing commands.
This will reveal the exact ATT packet format.
"""
import asyncio
import subprocess
import time
import signal
import os
from bleak import BleakClient

DEVICE_MAC = "FC:E3:27:DF:34:61"
COMMAND_UUID = "7e400003-b534-f393-68a9-e50e24dcca95"

def start_btmon_capture(filename):
    """Start btmon in background, saving to file."""
    cmd = ["btmon", "-i", "hci1", "-w", filename]
    proc = subprocess.Popen(
        cmd,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    time.sleep(2)  # Let btmon start
    return proc

def stop_btmon_capture(proc):
    """Stop btmon capture."""
    proc.send_signal(signal.SIGINT)
    proc.wait(timeout=5)

async def test_command(client, name, data, wait_sec=3):
    """Test a command and observe LED."""
    print(f"\n{'='*60}")
    print(f"TEST: {name}")
    print(f"Data: {data.hex()}")
    print(f"WATCH THE LED! Waiting {wait_sec}s...")
    print(f"{'='*60}")
    
    try:
        # Use write without response (Write Command)
        await client.write_gatt_char(COMMAND_UUID, data, response=False)
        print("Write sent (no response)")
    except Exception as e:
        print(f"Write error: {e}")
    
    await asyncio.sleep(wait_sec)

async def main():
    capture_file = "/tmp/btmon_capture.pcap"
    
    print("Starting btmon capture...")
    btmon_proc = start_btmon_capture(capture_file)
    print(f"btmon PID: {btmon_proc.pid}")
    
    try:
        print(f"\nConnecting to {DEVICE_MAC}...")
        async with BleakClient(DEVICE_MAC) as client:
            print("Connected!")
            
            # Test 1: Stop everything
            await test_command(client, "StopSignal (0x01)", bytes([0x01]), 2)
            
            # Test 2: StartSignal
            await test_command(client, "StartSignal (0x00)", bytes([0x00]), 3)
            
            # Test 3: StopSignal
            await test_command(client, "StopSignal (0x01)", bytes([0x01]), 2)
            
            # Test 4: StartFPG (should turn ON LED)
            await test_command(client, "StartFPG (0x16) - WATCH FOR LED!", bytes([0x16]), 5)
            
            # Test 5: StopFPG (should turn OFF LED)
            await test_command(client, "StopFPG (0x17) - WATCH FOR LED!", bytes([0x17]), 3)
            
            # Test 6: Try longer format [0x16, 0x00, 0x00, 0x00, 0x00]
            await test_command(client, "StartFPG with padding", bytes([0x16, 0x00, 0x00, 0x00, 0x00]), 5)
            
            # Test 7: Stop
            await test_command(client, "StopFPG (0x17)", bytes([0x17]), 2)
            
            print("\nDisconnecting...")
        
        print("Disconnected.")
        
    finally:
        print("\nStopping btmon capture...")
        stop_btmon_capture(btmon_proc)
        print(f"Capture saved to: {capture_file}")
        print(f"File size: {os.path.getsize(capture_file)} bytes")
        print("\nAnalyze with: btmon -r", capture_file)

if __name__ == "__main__":
    asyncio.run(main())
