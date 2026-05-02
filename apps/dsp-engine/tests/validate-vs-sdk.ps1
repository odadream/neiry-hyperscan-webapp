# Validation Script: SDK vs DSP Engine
# Compares raw EEG data from native Capsule SDK vs our DSP Engine pipeline
#
# Usage:
#   .\validate-vs-sdk.ps1 -Duration 60 -DeviceLabel 5
#
# Prerequisites:
#   - Headband Pro #5 charged and nearby
#   - Capsule SDK v2.0.40 installed (CapsuleClient.dll)
#   - ESP32-C5 bridge connected to COM4
#   - Python dependencies: pylsl, numpy, scipy, python-osc

param(
    [int]$Duration = 60,
    [string]$DeviceLabel = "5",
    [string]$DeviceMac = "c1:b9:9b:4e:88:70",
    [string]$DeviceSerial = "822222",
    [switch]$SkipSDK,
    [switch]$SkipDSP,
    [switch]$Help
)

if ($Help) {
    Write-Host @"
SDK vs DSP Engine Validation
============================

Records EEG from the SAME headband using both native SDK and our DSP pipeline,
then compares the signals for equivalence.

Parameters:
    -Duration      Recording duration per phase in seconds (default: 60)
    -DeviceLabel   Device label number (default: 5)
    -DeviceMac     Full MAC address (default: c1:b9:9b:4e:88:70)
    -DeviceSerial  Factory serial number (default: 822222)
    -SkipSDK       Skip SDK phase (use existing recording)
    -SkipDSP       Skip DSP phase (use existing recording)
    -Help          Show this help

Example:
    .\validate-vs-sdk.ps1 -Duration 120 -DeviceLabel 5

Output files in var/validation/:
    sdk_dev5_120s.csv   - Native SDK recording (raw + processed)
    dsp_dev5_120s.csv   - DSP Engine LSL recording (raw from bridge)
    comparison.png      - Visual comparison (if matplotlib available)
"@ -ForegroundColor Cyan
    exit 0
}

$ErrorActionPreference = "Stop"
$root = Join-Path (Split-Path -Parent $MyInvocation.MyCommand.Path) "..\..\.."
$validationDir = Join-Path $root "var\validation"
$hotswapPy = Join-Path $root "apps\cli\src\tools\hotswap\hotswap.py"
$sdkRecorder = Join-Path $root "apps\cli\src\tools\validation\sdk-eeg-recorder.py"
$lslRecorder = Join-Path $root "apps\cli\src\tools\validation\lsl-eeg-recorder.py"
$compareScript = Join-Path $root "apps\cli\src\tools\validation\compare-eeg-csv.py"
$bridgeStart = Join-Path $root "scripts\esp32-bridge-start.ps1"
$dspEngine = Join-Path $root "apps\dsp-engine\src\main.py"
$dspConfig = Join-Path $root "apps\dsp-engine\config.json"

# Ensure validation directory exists
if (-not (Test-Path $validationDir)) {
    New-Item -ItemType Directory -Path $validationDir -Force | Out-Null
}

$timestamp = Get-Date -Format "yyyyMMdd_HHmmss"
$sdkOut = Join-Path $validationDir "sdk_dev${DeviceLabel}_${Duration}s_${timestamp}.csv"
$dspOut = Join-Path $validationDir "dsp_dev${DeviceLabel}_${Duration}s_${timestamp}.csv"

function Show-Header($title) {
    Write-Host ""
    Write-Host ("=" * 60) -ForegroundColor Cyan
    Write-Host "  $title" -ForegroundColor Cyan
    Write-Host ("=" * 60) -ForegroundColor Cyan
}

function Wait-Confirmation($message) {
    Write-Host ""
    Write-Host $message -ForegroundColor Yellow
    Write-Host "Press ENTER to continue..." -NoNewline -ForegroundColor Gray
    [void][System.Console]::ReadLine()
}

function Check-HotswapDevice() {
    Write-Host "`n[Check] Scanning for device $DeviceLabel (MAC: $DeviceMac)..." -ForegroundColor Green
    try {
        $status = python $hotswapPy status 2>$null
        if ($status -match $DeviceSerial) {
            Write-Host "  Device found in hotswap registry." -ForegroundColor Green
            return $true
        } else {
            Write-Host "  WARNING: Device $DeviceLabel not found in hotswap status." -ForegroundColor Red
            Write-Host "  It may be powered off or not yet paired." -ForegroundColor Yellow
            return $false
        }
    } catch {
        Write-Host "  ERROR checking hotswap status: $_" -ForegroundColor Red
        return $false
    }
}

function Switch-DeviceAdapter($adapter, $owner) {
    Write-Host "`n[Hotswap] Switching device $DeviceMac to $adapter (owner: $owner)..." -ForegroundColor Green
    python $hotswapPy switch --device $DeviceMac --adapter $adapter --owner $owner
    if ($LASTEXITCODE -ne 0) {
        Write-Host "  Hotswap switch failed. You may need to manually pair the device." -ForegroundColor Red
    }
}

# ========================================================================
# PHASE A: SDK Recording
# ========================================================================
if (-not $SkipSDK) {
    Show-Header "PHASE A: Record via Native SDK"
    
    # Check Capsule DLL
    $capsuleDll = $env:CAPSULE_DLL
    if (-not $capsuleDll -or -not (Test-Path $capsuleDll)) {
        $capsuleDll = "D:\YandexDisk\_ODA2\Software\LAB Neiry\Capsule v2.0.40\CapsuleAPI\Windows\Capsule Python\CapsuleClientPython\CapsuleClient.dll"
    }
    if (-not (Test-Path $capsuleDll)) {
        Write-Host "ERROR: CapsuleClient.dll not found. Set CAPSULE_DLL env var." -ForegroundColor Red
        exit 1
    }
    Write-Host "[SDK] CapsuleClient.dll: $capsuleDll" -ForegroundColor Gray
    
    # Switch to Windows
    Check-HotswapDevice
    Wait-Confirmation @"
    ACTION REQUIRED: Put headband #5 in PAIRING MODE for Windows
    
    1. Ensure headband #5 is ON (LED slow blink or solid)
    2. Long-press button ~5 seconds until LED blinks FAST (pairing mode)
    3. Keep the headband near the PC
    
    Then press ENTER to switch bonding to Windows adapter.
"@
    Switch-DeviceAdapter "windows_intel" "windows_intel"
    
    Wait-Confirmation @"
    ACTION REQUIRED: Verify Windows pairing
    
    1. Check Windows Bluetooth settings - headband should appear
    2. If prompted, complete pairing in Windows Settings
    3. Ensure no other app (CLI, TD) is using the headband
    
    Press ENTER when ready to start SDK recording.
"@
    
    Write-Host "`n[SDK] Starting recording for ${Duration}s..." -ForegroundColor Green
    Write-Host "  Output: $sdkOut" -ForegroundColor Gray
    
    $env:CAPSULE_DLL = $capsuleDll
    $env:EEG_DEVICE_TYPE = "Band"
    python $sdkRecorder --duration $Duration --out $sdkOut
    
    if (-not (Test-Path $sdkOut)) {
        Write-Host "ERROR: SDK recording failed - output file not created." -ForegroundColor Red
        exit 1
    }
    
    $sdkSize = (Get-Item $sdkOut).Length
    Write-Host "  SDK recording complete: $sdkSize bytes" -ForegroundColor Green
} else {
    # Find existing SDK recording
    $existing = Get-ChildItem $validationDir -Filter "sdk_dev${DeviceLabel}_*.csv" | Sort-Object LastWriteTime -Descending | Select-Object -First 1
    if ($existing) {
        $sdkOut = $existing.FullName
        Write-Host "[SkipSDK] Using existing: $sdkOut" -ForegroundColor Yellow
    } else {
        Write-Host "ERROR: No existing SDK recording found." -ForegroundColor Red
        exit 1
    }
}

# ========================================================================
# PHASE B: DSP Engine Recording
# ========================================================================
if (-not $SkipDSP) {
    Show-Header "PHASE B: Record via DSP Engine (ESP32 + LSL)"
    
    # Switch to ESP32
    Check-HotswapDevice
    Wait-Confirmation @"
    ACTION REQUIRED: Put headband #5 in PAIRING MODE for ESP32
    
    1. Disconnect / power-cycle headband #5
    2. Long-press button ~5 seconds until LED blinks FAST (pairing mode)
    3. Keep headband near ESP32-C5
    
    Then press ENTER to switch bonding to ESP32.
"@
    Switch-DeviceAdapter "esp32_c5" "windows_intel"
    
    Wait-Confirmation @"
    ACTION REQUIRED: Verify ESP32 pairing
    
    1. ESP32 should scan and connect to headband #5
    2. Bridge should create LSL outlet: Neiry-$DeviceMac
    3. You can check with: python -m pylsl list_streams
    
    Press ENTER when ESP32 shows connected.
"@
    
    # Start bridge if not running
    Write-Host "`n[Bridge] Checking if bridge is running..." -ForegroundColor Green
    try {
        $health = Invoke-RestMethod -Uri "http://127.0.0.1:18777/health" -Method GET -TimeoutSec 2
        Write-Host "  Bridge already running." -ForegroundColor Green
    } catch {
        Write-Host "  Starting bridge..." -ForegroundColor Yellow
        & $bridgeStart -Port COM4 -TargetMacs $DeviceMac
        Start-Sleep 5
    }
    
    # Start DSP Engine (in background)
    Write-Host "`n[DSP] Starting DSP Engine..." -ForegroundColor Green
    $env:DSP_CONFIG = $dspConfig
    $dspJob = Start-Job -ScriptBlock {
        param($py, $cfg)
        $env:DSP_CONFIG = $cfg
        python $py
    } -ArgumentList $dspEngine, $dspConfig
    
    Start-Sleep 5
    
    # Start LSL recorder
    Write-Host "`n[LSL] Starting LSL recorder for ${Duration}s..." -ForegroundColor Green
    Write-Host "  Stream: Neiry-$DeviceMac" -ForegroundColor Gray
    Write-Host "  Output: $dspOut" -ForegroundColor Gray
    
    python $lslRecorder --name "Neiry-$DeviceMac" --duration $Duration --out $dspOut
    
    # Stop DSP Engine
    Write-Host "`n[DSP] Stopping DSP Engine..." -ForegroundColor Yellow
    Stop-Job $dspJob -ErrorAction SilentlyContinue
    Remove-Job $dspJob -Force -ErrorAction SilentlyContinue
    
    if (-not (Test-Path $dspOut)) {
        Write-Host "ERROR: DSP recording failed - output file not created." -ForegroundColor Red
        exit 1
    }
    
    $dspSize = (Get-Item $dspOut).Length
    Write-Host "  DSP recording complete: $dspSize bytes" -ForegroundColor Green
} else {
    $existing = Get-ChildItem $validationDir -Filter "dsp_dev${DeviceLabel}_*.csv" | Sort-Object LastWriteTime -Descending | Select-Object -First 1
    if ($existing) {
        $dspOut = $existing.FullName
        Write-Host "[SkipDSP] Using existing: $dspOut" -ForegroundColor Yellow
    } else {
        Write-Host "ERROR: No existing DSP recording found." -ForegroundColor Red
        exit 1
    }
}

# ========================================================================
# PHASE C: Comparison
# ========================================================================
Show-Header "PHASE C: Compare Recordings"

Write-Host "  SDK:  $sdkOut" -ForegroundColor Gray
Write-Host "  DSP:  $dspOut" -ForegroundColor Gray

Write-Host "`n[Compare] Running comparison..." -ForegroundColor Green
try {
    python $compareScript $sdkOut $dspOut
    Write-Host "`nComparison complete!" -ForegroundColor Green
} catch {
    Write-Host "  Comparison script error: $_" -ForegroundColor Red
    Write-Host "  You can run manually:" -ForegroundColor Yellow
    Write-Host "    python $compareScript `"$sdkOut`" `"$dspOut`"" -ForegroundColor Gray
}

Write-Host ""
Write-Host ("=" * 60) -ForegroundColor Cyan
Write-Host "  VALIDATION COMPLETE" -ForegroundColor Cyan
Write-Host ("=" * 60) -ForegroundColor Cyan
Write-Host "  SDK output:  $sdkOut"
Write-Host "  DSP output:  $dspOut"
Write-Host "  Directory:   $validationDir"
Write-Host ""
