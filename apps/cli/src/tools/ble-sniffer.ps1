#Requires -RunAsAdministrator
<#
.SYNOPSIS
    Windows BLE Sniffer for Neiry Headband via ETW tracing
.DESCRIPTION
    Captures Bluetooth HCI traffic using Windows ETW providers.
    
    REQUIRES ADMINISTRATOR PRIVILEGES!
    
    Usage (Admin PowerShell):
        cd "D:\YandexDisk\_ODA2\Software\LAB Neiry\neiry-hyperscan-webapp\apps\cli\src\tools"
        .\ble-sniffer.ps1
#>

param(
    [string]$OutputDir = "D:\YandexDisk\_ODA2\Software\LAB Neiry\neiry-hyperscan-webapp\logs\ble-captures",
    [int]$SdkRunSeconds = 20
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

# Setup paths
New-Item -ItemType Directory -Force -Path $OutputDir | Out-Null
$ts = Get-Date -Format "yyyyMMdd_HHmmss"
$etlPath = "$OutputDir\ble_capture_$ts.etl"
$csvPath = "$OutputDir\ble_capture_$ts.csv"
$logPath = "$OutputDir\ble_capture_$ts.log"

Write-Host "========================================" -ForegroundColor Cyan
Write-Host "  WINDOWS BLE SNIFFER" -ForegroundColor Cyan
Write-Host "========================================" -ForegroundColor Cyan
Write-Host ""
Write-Host "Output directory: $OutputDir" -ForegroundColor Yellow
Write-Host ""

# Clean up any previous session
Write-Host "[1/6] Cleaning up previous sessions..." -ForegroundColor Green
logman stop "BthSniffer" -ets 2>$null
logman delete "BthSniffer" -ets 2>$null
Start-Sleep -Seconds 2

# Start ETW trace with multiple Bluetooth providers
Write-Host "[2/6] Starting ETW trace..." -ForegroundColor Green
$providers = @(
    @{Name="Microsoft-Windows-Bluetooth-Bthmini"; Guid="{DB25B328-A6F6-444F-9D97-A50E20217D16}"},
    @{Name="Microsoft-Windows-Bluetooth-BTHPORT"; Guid="{8F15E1C4-8E43-41E1-9D59-6CC70D5FB6B6}"},
    @{Name="Microsoft-Windows-Bluetooth-BthLEPrepairing"; Guid="{4AF188AC-E9C4-4C11-B07B-1FABC07DFEB2}"},
    @{Name="Microsoft-Windows-Bluetooth-Policy"; Guid="{0602ECEF-6381-4BC0-AEDA-EB9BB919B276}"}
)

$providerArgs = ($providers | ForEach-Object { "`"$($_.Name)`" 0x7fffffff 0x5" }) -join " "

# Use netsh trace for better capture
Write-Host "Starting netsh trace..." -ForegroundColor Gray
$netshResult = netsh trace start scenario=WirelessLAN tracing=yes capture=yes report=yes maxsize=512 2>&1
Write-Host "Netsh: $netshResult" -ForegroundColor Gray

# Also start logman trace
Write-Host "Starting logman trace..." -ForegroundColor Gray
$logmanResult = logman start BthSniffer -p Microsoft-Windows-Bluetooth-Bthmini 0x7fffffff 0x5 -ets 2>&1
Write-Host "Logman: $logmanResult" -ForegroundColor Gray

# Alternative: use Windows Performance Recorder
$wprProfile = @"
<?xml version="1.0" encoding="utf-8"?>
<WindowsPerformanceRecorder Version="1.0">
  <Profiles>
    <EventCollector Id="BthCollector" Name="Bluetooth Collector">
      <BufferSize Value="256"/>
      <Buffers Value="100"/>
    </EventCollector>
    <EventProvider Id="BthMini" Name="Microsoft-Windows-Bluetooth-Bthmini"/>
    <EventProvider Id="BthPort" Name="Microsoft-Windows-Bluetooth-BTHPORT"/>
    <Profile Id="BthProfile.Verbose.File" Name="BthProfile" DetailLevel="Verbose" LoggingMode="File">
      <Collectors>
        <EventCollectorId Value="BthCollector">
          <EventProviders>
            <EventProviderId Value="BthMini"/>
            <EventProviderId Value="BthPort"/>
          </EventProviders>
        </EventCollectorId>
      </Collectors>
    </Profile>
  </Profiles>
</WindowsPerformanceRecorder>
"@

$wprFile = "$env:TEMP\bth_profile.wprp"
$wprProfile | Out-File -FilePath $wprFile -Encoding UTF8

Write-Host ""
Write-Host "[3/6] Starting WPR trace..." -ForegroundColor Green
wpr -start $wprFile -filemode 2>&1 | Out-Null

# Run SDK test
Write-Host ""
Write-Host "[4/6] Running SDK test (watch for RED LED)..." -ForegroundColor Green
Write-Host "----------------------------------------" -ForegroundColor Red
Write-Host "  RED LED SHOULD TURN ON NOW!" -ForegroundColor Red
Write-Host "----------------------------------------" -ForegroundColor Red
Write-Host ""

$pythonDir = "D:\YandexDisk\_ODA2\Software\LAB Neiry\Capsule v2.0.40\CapsuleAPI\Windows\Capsule Python\CapsuleClientPython"
$pythonScript = "$pythonDir\sdk_ctypes_v3.py"

Push-Location $pythonDir
try {
    python $pythonScript
} finally {
    Pop-Location
}

# Wait for disconnect to complete
Write-Host ""
Write-Host "Waiting for BLE disconnect to settle..." -ForegroundColor Gray
Start-Sleep -Seconds 5

# Stop traces
Write-Host ""
Write-Host "[5/6] Stopping traces..." -ForegroundColor Green

# Stop WPR
wpr -stop "$etlPath" 2>&1 | Out-Null
Write-Host "WPR trace saved to: $etlPath" -ForegroundColor Gray

# Stop logman
logman stop BthSniffer -ets 2>$null

# Stop netsh
netsh trace stop 2>&1 | Out-Null

# Export to readable format
Write-Host ""
Write-Host "[6/6] Exporting to readable format..." -ForegroundColor Green

# Try tracerpt for CSV export
try {
    tracerpt "$etlPath" -o "$csvPath" -of CSV -y 2>$null
    if (Test-Path $csvPath) {
        Write-Host "CSV export: $csvPath" -ForegroundColor Green
    }
} catch {
    Write-Warning "tracerpt CSV export failed"
}

# Try to extract with netsh
$netshCab = "$OutputDir\netsh_bth_$ts.cab"
try {
    # netsh creates a cab file with the trace
    $netshTraces = Get-ChildItem "$env:TEMP\NetTraces*" -Directory -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 1
    if ($netshTraces) {
        Write-Host "Netsh trace found: $($netshTraces.FullName)" -ForegroundColor Gray
    }
} catch {
    Write-Warning "Netsh export failed"
}

# Summary
Write-Host ""
Write-Host "========================================" -ForegroundColor Cyan
Write-Host "  CAPTURE COMPLETE" -ForegroundColor Cyan
Write-Host "========================================" -ForegroundColor Cyan
Write-Host ""

$files = Get-ChildItem $OutputDir | Where-Object { $_.Name -like "*${ts}*" } | Sort-Object Length -Descending
if ($files) {
    $files | Format-Table Name, @{Label="Size"; Expression={"{0:N0} KB" -f ($_.Length/1KB)}}, LastWriteTime
} else {
    Write-Host "No capture files found in $OutputDir" -ForegroundColor Yellow
}

Write-Host ""
Write-Host "ANALYSIS OPTIONS:" -ForegroundColor Green
Write-Host "  1. Open ETL in Windows Performance Analyzer (WPA)" 
Write-Host "  2. Convert ETL to pcap with: etl2pcapng.exe $etlPath output.pcapng"
Write-Host "  3. Use Message Analyzer (deprecated but works)"
Write-Host "  4. Parse CSV manually"
Write-Host ""
Write-Host "SDK TEST FILES:" -ForegroundColor Green
Write-Host "  Reference test: $pythonScript"
Write-Host "  No Cardio test: $pythonDir\sdk_ctypes_no_cardio.py"
Write-Host ""
