#Requires -RunAsAdministrator
<#
.SYNOPSIS
    Windows BLE HCI Capture via ETW (BTHUSB provider)
.DESCRIPTION
    Captures Bluetooth HCI USB traffic using Windows ETW.
    Must be run as Administrator!
    
    Usage (Admin PowerShell):
        .\run-etw-capture.ps1 -Script sdk_ctypes_v3.py
#>

param(
    [string]$Script = "sdk_ctypes_v3.py",
    [string]$OutputDir = "D:\YandexDisk\_ODA2\Software\LAB Neiry\neiry-hyperscan-webapp\logs\ble-captures",
    [int]$SdkTimeoutSec = 60
)

$ErrorActionPreference = "Stop"

# Verify admin
$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$principal = New-Object Security.Principal.WindowsPrincipal($identity)
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    Write-Host "ERROR: Must run as Administrator!" -ForegroundColor Red
    Write-Host "Right-click PowerShell -> Run as Administrator" -ForegroundColor Yellow
    exit 1
}

# Setup
New-Item -ItemType Directory -Force -Path $OutputDir | Out-Null
$ts = Get-Date -Format "yyyyMMdd_HHmmss"
$etlFile = "$OutputDir\bthusb_$ts.etl"
$csvFile = "$OutputDir\bthusb_$ts.csv"

$SDK_DIR = "D:\YandexDisk\_ODA2\Software\LAB Neiry\Capsule v2.0.40\CapsuleAPI\Windows\Capsule Python\CapsuleClientPython"
$scriptPath = "$SDK_DIR\$Script"

Write-Host "========================================" -ForegroundColor Cyan
Write-Host "  BLE HCI CAPTURE (ETW BTHUSB)" -ForegroundColor Cyan
Write-Host "========================================" -ForegroundColor Cyan
Write-Host ""
Write-Host "Output: $etlFile" -ForegroundColor Yellow
Write-Host "SDK:    $scriptPath" -ForegroundColor Yellow
Write-Host ""

# Clean up
Write-Host "[1/5] Cleaning up previous traces..." -ForegroundColor Green
logman stop BthUsbTrace -ets 2>$null
logman delete BthUsbTrace -ets 2>$null
Start-Sleep -Seconds 2

# Start ETW trace
Write-Host "[2/5] Starting BTHUSB ETW trace..." -ForegroundColor Green
$createResult = logman create trace BthUsbTrace -ow -o "$etlFile" -p "Microsoft-Windows-BTH-BTHUSB" 0x7fffffff 0x5 -ets 2>&1
Write-Host "  Create: $createResult"

$startResult = logman start BthUsbTrace -ets 2>&1
Write-Host "  Start: $startResult"

# Verify
$status = logman query BthUsbTrace -ets 2>&1
if ($status -notmatch "Running") {
    Write-Host "ERROR: Trace not running!" -ForegroundColor Red
    exit 1
}
Write-Host "  Trace RUNNING" -ForegroundColor Green

# Run SDK test
Write-Host ""
Write-Host "[3/5] Running SDK test (watch for RED LED)..." -ForegroundColor Green
Write-Host "----------------------------------------" -ForegroundColor Red
Write-Host "  RED LED SHOULD TURN ON NOW!" -ForegroundColor Red
Write-Host "----------------------------------------" -ForegroundColor Red
Write-Host ""

$sdkJob = Start-Job -ScriptBlock {
    param($dir, $script)
    Set-Location $dir
    & python $script
} -ArgumentList $SDK_DIR, $Script

# Wait for SDK with timeout
$completed = $sdkJob | Wait-Job -Timeout $SdkTimeoutSec
if (-not $completed) {
    Write-Host "WARNING: SDK timeout, stopping..." -ForegroundColor Yellow
    Stop-Job $sdkJob
}

$sdkOutput = Receive-Job $sdkJob
Remove-Job $sdkJob

Write-Host ""
Write-Host "SDK Output:" -ForegroundColor Gray
$sdkOutput | ForEach-Object { Write-Host "  $_" }

# Stop trace
Write-Host ""
Write-Host "[4/5] Stopping trace..." -ForegroundColor Green
$stopResult = logman stop BthUsbTrace -ets 2>&1
Write-Host "  Stop: $stopResult"

# Export to CSV
Write-Host ""
Write-Host "[5/5] Exporting to CSV..." -ForegroundColor Green
try {
    tracerpt "$etlFile" -o "$csvFile" -of CSV -y 2>$null
    if (Test-Path $csvFile) {
        $lines = (Get-Content $csvFile | Measure-Object).Count
        Write-Host "  CSV: $csvFile ($lines lines)" -ForegroundColor Green
    }
} catch {
    Write-Warning "CSV export failed"
}

# Summary
Write-Host ""
Write-Host "========================================" -ForegroundColor Cyan
Write-Host "  CAPTURE COMPLETE" -ForegroundColor Cyan
Write-Host "========================================" -ForegroundColor Cyan

$files = Get-ChildItem $OutputDir | Where-Object { $_.Name -like "*${ts}*" } | Sort-Object Length -Descending
if ($files) {
    $files | Format-Table Name, @{Label="Size"; Expression={"{0:N0} KB" -f ($_.Length/1KB)}}, LastWriteTime
} else {
    Write-Host "No capture files found!" -ForegroundColor Yellow
}

Write-Host ""
Write-Host "ANALYSIS:" -ForegroundColor Green
Write-Host "  1. Open ETL in Windows Performance Analyzer (WPA)"
Write-Host "  2. Or use: tracerpt $etlFile -o output.xml -of XML"
Write-Host "  3. Look for ATT Write Commands during connection setup"
