#!/usr/bin/env python3
"""
Test script for Neiry Headband Pro BLE command protocol.
Based on reverse-engineered findings from BrainBit LLC neurosdk2 SDK.

Key findings:
- Neiry Headband = BrainBit Headband (SensorFamily=11)
- Commands are sent to handle 0x001D (UUID 7e400003)
- CommandStartFPG = 22 (0x16) - starts PPG + turns ON LED
- CommandStopFPG = 23 (0x17) - stops PPG + turns OFF LED
- ParameterRedAmplitude = 29, ParameterIrAmplitude = 28
- Amplitude values: 0-7 = 0%,14%,28%,42%,56%,70%,84%,100%
"""

import asyncio
import sys
from bleak import BleakClient

DEVICE_MAC = "FC:E3:27:DF:34:61"  # Headband 822058
COMMAND_HANDLE = 0x001C  # 7e400003 - write characteristic (actual handle from discovery)

# Commands from neurosdk2 cmn_type.h
class SensorCommand:
    StartSignal = 0
    StopSignal = 1
    StartResist = 2
    StopResist = 3
    StartMEMS = 4
    StopMEMS = 5
    StartFPG = 22
    StopFPG = 23
    StartSignalAndResist = 24
    StopSignalAndResist = 25

class SensorParameter:
    IrAmplitude = 28
    RedAmplitude = 29

async def send_command(client, cmd_byte):
    """Send a single-byte command to the device."""
    data = bytes([cmd_byte])
    print(f"  -> Writing to handle 0x{COMMAND_HANDLE:04X}: {data.hex()}")
    try:
        await client.write_gatt_char(COMMAND_HANDLE, data, response=True)
        print(f"  <- Write successful")
        return True
    except Exception as e:
        print(f"  <- Write failed: {e}")
        return False

async def send_parameter(client, param_code, value):
    """Send parameter set command. Format: [param_code, value]"""
    data = bytes([param_code, value])
    print(f"  -> Writing parameter to handle 0x{COMMAND_HANDLE:04X}: {data.hex()} (param={param_code}, value={value})")
    try:
        await client.write_gatt_char(COMMAND_HANDLE, data, response=True)
        print(f"  <- Write successful")
        return True
    except Exception as e:
        print(f"  <- Write failed: {e}")
        return False

async def test_basic_commands(client):
    """Test basic single-byte commands."""
    print("\n=== TEST 1: Basic Commands ===")
    
    # Test StopSignal (should be safe)
    print("\nTest 1a: StopSignal (0x01)")
    await send_command(client, SensorCommand.StopSignal)
    await asyncio.sleep(1)
    
    # Test StartSignal
    print("\nTest 1b: StartSignal (0x00)")
    await send_command(client, SensorCommand.StartSignal)
    await asyncio.sleep(3)
    
    # Test StopSignal again
    print("\nTest 1c: StopSignal (0x01)")
    await send_command(client, SensorCommand.StopSignal)
    await asyncio.sleep(1)

async def test_fpg_commands(client):
    """Test FPG (PPG/Cardio) commands - these should control LED!"""
    print("\n=== TEST 2: FPG Commands (LED Control) ===")
    
    # Test StopFPG (should turn OFF LED)
    print("\nTest 2a: StopFPG (0x17) - should turn OFF LED")
    await send_command(client, SensorCommand.StopFPG)
    await asyncio.sleep(2)
    
    # Test StartFPG (should turn ON LED)
    print("\nTest 2b: StartFPG (0x16) - should turn ON LED")
    await send_command(client, SensorCommand.StartFPG)
    await asyncio.sleep(5)
    
    # Test StopFPG again
    print("\nTest 2c: StopFPG (0x17) - should turn OFF LED")
    await send_command(client, SensorCommand.StopFPG)
    await asyncio.sleep(2)

async def test_amplitude_parameters(client):
    """Test setting LED amplitude parameters."""
    print("\n=== TEST 3: LED Amplitude Parameters ===")
    
    # Set RedAmplitude to 100% (7)
    print("\nTest 3a: Set RedAmplitude = 100% (7)")
    await send_parameter(client, SensorParameter.RedAmplitude, 7)
    await asyncio.sleep(1)
    
    # Set IrAmplitude to 100% (7)
    print("\nTest 3b: Set IrAmplitude = 100% (7)")
    await send_parameter(client, SensorParameter.IrAmplitude, 7)
    await asyncio.sleep(1)
    
    # Start FPG with high amplitude
    print("\nTest 3c: StartFPG with 100% amplitude")
    await send_command(client, SensorCommand.StartFPG)
    await asyncio.sleep(5)
    
    # Set RedAmplitude to 42% (3)
    print("\nTest 3d: Set RedAmplitude = 42% (3) while running")
    await send_parameter(client, SensorParameter.RedAmplitude, 3)
    await asyncio.sleep(3)
    
    # Stop FPG
    print("\nTest 3e: StopFPG")
    await send_command(client, SensorCommand.StopFPG)
    await asyncio.sleep(1)

async def test_combined_modes(client):
    """Test combined modes."""
    print("\n=== TEST 4: Combined Modes ===")
    
    # Start Signal + Resist
    print("\nTest 4a: StartSignalAndResist (0x18)")
    await send_command(client, SensorCommand.StartSignalAndResist)
    await asyncio.sleep(3)
    
    # Stop
    print("\nTest 4b: StopSignalAndResist (0x19)")
    await send_command(client, SensorCommand.StopSignalAndResist)
    await asyncio.sleep(1)

async def test_alt_parameter_format(client):
    """Test alternative parameter formats."""
    print("\n=== TEST 5: Alternative Parameter Formats ===")
    
    # Try format: [0xFF, param_code, value]
    print("\nTest 5a: Format [0xFF, param_code, value]")
    data = bytes([0xFF, SensorParameter.RedAmplitude, 7])
    print(f"  -> Writing: {data.hex()}")
    try:
        await client.write_gatt_char(COMMAND_HANDLE, data, response=True)
        print(f"  <- Success")
    except Exception as e:
        print(f"  <- Failed: {e}")
    await asyncio.sleep(1)
    
    # Try format: [0x80 | param_code, value]
    print("\nTest 5b: Format [0x80 | param_code, value]")
    data = bytes([0x80 | SensorParameter.RedAmplitude, 7])
    print(f"  -> Writing: {data.hex()}")
    try:
        await client.write_gatt_char(COMMAND_HANDLE, data, response=True)
        print(f"  <- Success")
    except Exception as e:
        print(f"  <- Failed: {e}")
    await asyncio.sleep(1)

async def main():
    print("="*70)
    print("Neiry Headband Pro - BLE Command Protocol Test")
    print("="*70)
    print(f"Device: {DEVICE_MAC}")
    print(f"Command handle: 0x{COMMAND_HANDLE:04X}")
    print()
    print("IMPORTANT: Watch the LED on the headband during tests!")
    print("The LED is on the forehead sensor pad.")
    print()
    
    print("Connecting...")
    async with BleakClient(DEVICE_MAC) as client:
        print(f"Connected: {client.is_connected}")
        
        # Explicitly discover services (required by bleak on Linux/BlueZ)
        print("Discovering services...")
        await client.get_services()
        
        # Get services for info
        services = client.services
        for service in services:
            if service.uuid.startswith("7e400001"):
                print(f"\nFound Neiry service: {service.uuid}")
                for char in service.characteristics:
                    print(f"  Char: {char.uuid} handle=0x{char.handle:04X} props={char.properties}")
        
        # Run tests
        await test_basic_commands(client)
        await test_fpg_commands(client)
        await test_amplitude_parameters(client)
        await test_combined_modes(client)
        await test_alt_parameter_format(client)
        
        # Final cleanup
        print("\n=== CLEANUP ===")
        print("Sending StopFPG and StopSignal")
        await send_command(client, SensorCommand.StopFPG)
        await send_command(client, SensorCommand.StopSignal)
        
    print("\nDisconnected.")

if __name__ == "__main__":
    asyncio.run(main())
