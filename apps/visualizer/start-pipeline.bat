@echo off
echo ========================================
echo Neiry Hyperscan - Full Pipeline Launcher
echo ========================================
echo.

REM Start WebSocket bridge
echo [1/3] Starting OSC/WebSocket Bridge...
start "OSC Bridge" powershell -NoExit -Command "cd '%~dp0apps/visualizer'; python src/osc-bridge.py --osc-port 7002 --ws-port 8080"
timeout /t 2 /nobreak >nul

REM Start demo data generator
echo [2/3] Starting Demo Data Generator...
start "Demo Data" powershell -NoExit -Command "cd '%~dp0apps/visualizer'; python src/demo-generator.py"
timeout /t 1 /nobreak >nul

REM Start HTTP server
echo [3/3] Starting HTTP Server...
start "HTTP Server" powershell -NoExit -Command "cd '%~dp0apps/visualizer'; python -m http.server 3000"
timeout /t 1 /nobreak >nul

echo.
echo ========================================
echo Pipeline running!
echo.
echo Visualizer: http://localhost:3000
echo WebSocket:  ws://localhost:8080
echo OSC:        udp://localhost:7002
echo.
echo Press any key to open browser...
pause >nul
start http://localhost:3000
