#Requires -RunAsAdministrator
<#
.SYNOPSIS
    Windows BLE Sniffer v3 - multi-provider ETW capture
.DESCRIPTION
    Captures from multiple Bluetooth ETW providers for maximum data.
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
$etlFile = "$OutputDir\ble_v3_$ts.etl"

Write-Host "========================================" -ForegroundColor Cyan
Write-Host "  WINDOWS BLE SNIFFER v3" -ForegroundColor Cyan
Write-Host "========================================" -ForegroundColor Cyan

# Clean up
logman stop BthV3 -ets 2>$null
logman delete BthV3 2>$null
Start-Sleep -Seconds 2

# Create trace with multiple providers
Write-Host "[1/3] Starting multi-provider trace..." -ForegroundColor Green

# Provider GUIDs for Bluetooth
$providers = @(
    "{DB25B328-A6F6-444F-9D97-A50E20217D16}",  # Bthmini
    "{8F15E1C4-8E43-41E1-9D59-6CC70D5FB6B6}",  # BTHPORT
    "{4AF188AC-E9C4-4C11-B07B-1FABC07DFEB2}",  # BthLEPrepairing
    "{0602ECEF-6381-4BC0-AEDA-EB9BB919B276}",  # Bluetooth-Policy
    "{E14B8061-186A-4B1E-8F73-7EAF2C246614}"   # Bluetooth-BthLE (undocumented)
)

# Build provider arguments
$providerArgs = @()
foreach ($guid in $providers) {
    $providerArgs += "-p"
    $providerArgs += $guid
    $providerArgs += "0x7fffffff"
    $providerArgs += "0x5"
}

# Create and start trace
$createArgs = @("create", "trace", "BthV3", "-ow", "-o", $etlFile) + $providerArgs + @("-ets")
& logman $createArgs 2>&1 | Out-Null

$startResult = logman start BthV3 -ets 2>&1
Write-Host "Trace started: $startResult"

# Run SDK test
Write-Host ""
Write-Host "[2/3] Running SDK test..." -ForegroundColor Green
Write-Host "WATCH FOR RED LED!" -ForegroundColor Red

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
Write-Host "[3/3] Stopping trace..." -ForegroundColor Green
logman stop BthV3 -ets 2>&1 | Out-Null

# Results
Write-Host ""
Write-Host "========================================" -ForegroundColor Cyan
if (Test-Path $etlFile) {
    $size = (Get-Item $etlFile).Length
    Write-Host "ETL: $etlFile ($size bytes)" -ForegroundColor Green
    
    # Export to multiple formats
    $csvFile = "$OutputDir\ble_v3_$ts.csv"
    tracerpt $etlFile -o $csvFile -of CSV -y 2>$null
    if (Test-Path $csvFile) {
        $csvLines = (Get-Content $csvFile | Measure-Object).Count
        Write-Host "CSV: $csvFile ($csvLines lines)" -ForegroundColor Green
    }
    
    # Try XML export
    $xmlFile = "$OutputDir\ble_v3_$ts.xml"
    tracerpt $etlFile -o $xmlFile -of XML 2>$null
    if (Test-Path $xmlFile) {
        Write-Host "XML: $xmlFile" -ForegroundColor Green
    }
} else {
    Write-Host "ERROR: ETL not found!" -ForegroundColor Red
}

Write-Host ""
Write-Host "Files:" -ForegroundColor Green
Get-ChildItem $OutputDir | Where-Object { $_.Name -like "*${ts}*" } | Format-Table Name, @{Label="SizeKB"; Expression={"{0:N1}" -f ($_.Length/1KB)}}, LastWriteTime
