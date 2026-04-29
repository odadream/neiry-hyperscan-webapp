@echo off
chcp 65001 >nul
echo ============================================================
echo PPG LED TEST SUITE
echo ============================================================
echo.
echo This script runs a series of BLE tests to find PPG activation.
echo.
echo INSTRUCTIONS:
echo 1. Keep the Headband device in view
echo 2. Device should be powered ON (short press button if needed)
echo 3. Close any other apps that might use the device
echo 4. After each test, you will be asked: "Did red LED turn on?"
echo 5. Answer y (yes) or n (no)
echo 6. The script logs all results for later analysis
echo.
echo Press any key to start...
pause >nul
cls

echo ============================================================
echo TEST 1: SDK Reference (official Capsule SDK)
echo ============================================================
echo.
echo The SDK test will run first to establish baseline.
echo Please watch the device and answer the questions.
echo.

cd /D "D:\YandexDisk\_ODA2\Software\LAB Neiry\Capsule v2.0.40\CapsuleAPI\Windows\Capsule Python\CapsuleClientPython"
python sdk_ppg_reference.py

echo.
echo SDK test complete.
echo Press any key to continue to BLE tests...
pause >nul
cls

echo ============================================================
echo TEST 2-26: BLE Settings Variations
echo ============================================================
echo.
echo Now running systematic BLE tests...
echo Device should reconnect automatically between tests.
echo.

cd /D "D:\YandexDisk\_ODA2\Software\LAB Neiry\neiry-hyperscan-webapp\apps\cli"
npx tsx src/tools/ppg-led-systematic-test.ts

echo.
echo ============================================================
echo TEST SUITE COMPLETE
echo ============================================================
echo.
echo Results saved to:
echo   - logs/ppg-led-test-*.jsonl
echo.
pause
