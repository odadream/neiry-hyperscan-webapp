#!/bin/bash
# Test headband commands using gatttool directly

MAC="FC:E3:27:DF:34:61"
HANDLE="0x001C"

echo "Testing Headband commands via gatttool..."
echo "MAC: $MAC"
echo "Handle: $HANDLE"
echo ""
echo "WATCH THE LED ON THE HEADBAND!"
echo "=================================="

# Connect and send commands
gatttool -b $MAC -t random --char-write-req -a $HANDLE -n 00 --listen &
PID=$!
sleep 3
kill $PID 2>/dev/null

echo ""
echo "Test 1: StartSignal (0x00) - sent"
echo "Did LED change?"
echo ""

# Try StartFPG
gatttool -b $MAC -t random --char-write-req -a $HANDLE -n 16 --listen &
PID=$!
sleep 3
kill $PID 2>/dev/null

echo "Test 2: StartFPG (0x16) - sent"
echo "Did LED turn ON?"
echo ""

# Try StopFPG  
gatttool -b $MAC -t random --char-write-req -a $HANDLE -n 17 --listen &
PID=$!
sleep 3
kill $PID 2>/dev/null

echo "Test 3: StopFPG (0x17) - sent"
echo "Did LED turn OFF?"
echo ""

echo "=================================="
echo "Tests complete."
