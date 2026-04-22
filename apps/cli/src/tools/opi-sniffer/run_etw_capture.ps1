# PowerShell script to run ETW capture + SDK test
param(
    [string]$OutputDir = "D:\YandexDisk\_ODA2\Software\LAB Neiry\neiry-hyperscan-webapp\logs\ble-captures\sdk_groundtruth"
)

$timestamp = Get-Date -Format "yyyyMMdd_HHmmss"
$etlFile = "$OutputDir\sdk_gt_$timestamp.etl"
$csvFile = "$OutputDir\sdk_gt_$timestamp.csv"

New-Item -ItemType Directory -Force -Path $OutputDir | Out-Null

Write-Host "=== ETW Capture + SDK Ground Truth ===" -ForegroundColor Cyan
Write-Host "Output: $etlFile" -ForegroundColor Gray

# Start ETW capture
Write-Host "`n[1/5] Starting ETW capture (BTHPORT)..." -ForegroundColor Yellow
netsh trace start provider=Microsoft-Windows-BTH-BTHPORT tracefile=$etlFile overwrite=yes

# Wait for user to put headband in pairing mode
Write-Host "`n[2/5] PUT HEADBAND IN PAIRING MODE NOW!" -ForegroundColor Green
Write-Host "     Long press button until LED blinks..." -ForegroundColor Green
Write-Host "     Then press ENTER to continue..." -ForegroundColor Green
Read-Host

# Run SDK test
Write-Host "`n[3/5] Running SDK test with Cardio..." -ForegroundColor Yellow
$sdkScript = "D:\YandexDisk\_ODA2\Software\LAB Neiry\neiry-hyperscan-webapp\apps\cli\src\tools\opi-sniffer\sdk_ctypes_v3.py"
python $sdkScript

# Stop capture
Write-Host "`n[4/5] Stopping ETW capture..." -ForegroundColor Yellow
netsh trace stop

# Convert to CSV
Write-Host "`n[5/5] Converting ETL to CSV..." -ForegroundColor Yellow
tracerpt $etlFile -o $csvFile -of CSV -y 2>$null

Write-Host "`n=== Done ===" -ForegroundColor Cyan
Write-Host "ETL: $etlFile" -ForegroundColor Gray
Write-Host "CSV: $csvFile" -ForegroundColor Gray
Write-Host "`nAnalyze with:"
Write-Host "  tshark -r $etlFile -Y 'btatt.opcode == 0x52' -T fields -e btatt.handle -e btatt.value"
