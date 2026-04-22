#Requires -RunAsAdministrator
<#
.SYNOPSIS
    Windows BLE Sniffer v2 - simplified ETW capture
.DESCRIPTION
    Uses logman only for reliable ETW capture.
    
    Usage (Admin PowerShell):
        .\ble-sniffer-v2.ps1
#>

param(
    [string]$OutputDir = "D:\YandexDisk\_ODA2\Software\LAB Neiry\neiry-hyperscan-webapp\logs\ble-captures"
)

$ErrorActionPreference = "Stop"

# Verify admin
$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$principal = New-Object Security.Principal.WindowsPrincipal($identity)
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    Write-Host "ERROR: Must run as Administrator!" -ForegroundColor Red
    exit 1
}

# Setup
New-Item -ItemType Directory -Force -Path $OutputDir | Out-Null
$ts = Get-Date -Format "yyyyMMdd_HHmmss"
$etlFile = "$OutputDir\ble_sniff_$ts.etl"

Write-Host "========================================" -ForegroundColor Cyan
Write-Host "  WINDOWS BLE SNIFFER v2" -ForegroundColor Cyan
Write-Host "========================================" -ForegroundColor Cyan
Write-Host "Output: $etlFile" -ForegroundColor Yellow
Write-Host ""

# Clean up
Write-Host "[1/4] Stopping any existing traces..." -ForegroundColor Green
logman stop BthSniffer -ets 2>$null
logman delete BthSniffer 2>$null
Start-Sleep -Seconds 2

# Start trace with explicit output file
Write-Host "[2/4] Starting logman trace..." -ForegroundColor Green
$createResult = logman create trace BthSniffer -ow -o "$etlFile" -p Microsoft-Windows-Bluetooth-Bthmini 0x7fffffff 0x5 -ets 2>&1
Write-Host "Create: $createResult"

# Start the trace
$startResult = logman start BthSniffer 2>&1
Write-Host "Start: $startResult"

# Run SDK test
Write-Host ""
Write-Host "[3/4] Running SDK test..." -ForegroundColor Green
Write-Host "WATCH FOR RED LED!" -ForegroundColor Red
Write-Host ""

$pythonDir = "D:\YandexDisk\_ODA2\Software\LAB Neiry\Capsule v2.0.40\CapsuleAPI\Windows\Capsule Python\CapsuleClientPython"
Push-Location $pythonDir
try {
    python sdk_ctypes_v3.py
} finally {
    Pop-Location
}

Start-Sleep -Seconds 5

# Stop trace
Write-Host ""
Write-Host "[4/4] Stopping trace..." -ForegroundColor Green
$stopResult = logman stop BthSniffer -ets 2>&1
Write-Host "Stop: $stopResult"

# Check result
Write-Host ""
Write-Host "========================================" -ForegroundColor Cyan
Write-Host "  RESULTS" -ForegroundColor Cyan
Write-Host "========================================" -ForegroundColor Cyan

if (Test-Path $etlFile) {
    $size = (Get-Item $etlFile).Length
    Write-Host "SUCCESS! ETL file created:" -ForegroundColor Green
    Write-Host "  $etlFile ($size bytes)" -ForegroundColor Yellow
    
    # Try to export
    $csvFile = "$OutputDir\ble_sniff_$ts.csv"
    try {
        tracerpt "$etlFile" -o "$csvFile" -of CSV -y 2>$null
        if (Test-Path $csvFile) {
            Write-Host "CSV export: $csvFile" -ForegroundColor Green
        }
    } catch {
        Write-Warning "CSV export failed"
    }
} else {
    Write-Host "ERROR: ETL file not found!" -ForegroundColor Red
    Write-Host "Checking alternative locations..." -ForegroundColor Yellow
    
    # Check system log location
    $sysLogs = Get-ChildItem "$env:SystemRoot\System32\LogFiles\WMI\*.etl" -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 3
    if ($sysLogs) {
        Write-Host "Found system ETL files:" -ForegroundColor Yellow
        $sysLogs | Format-Table Name, Length, LastWriteTime
    }
}

# List all files in output dir
Write-Host ""
Write-Host "Files in output directory:" -ForegroundColor Green
Get-ChildItem $OutputDir | Where-Object { $_.Name -like "*$ts*" } | Format-Table Name, @{Label="Size"; Expression={"{0:N0} KB" -f ($_.Length/1KB)}}, LastWriteTime
