# DSP Engine Integration Test
# Starts mock LSL streams, DSP Engine, and OSC sniffer
param(
    [int]$Duration = 20,
    [switch]$KeepOutput
)

$ErrorActionPreference = "Stop"
$root = Join-Path (Split-Path -Parent $MyInvocation.MyCommand.Path) ".."
Set-Location $root

# Ensure output dir exists
$outDir = "var/data/sessions"
if (-not (Test-Path $outDir)) {
    New-Item -ItemType Directory -Path $outDir -Force | Out-Null
}

Write-Host "=== DSP Engine Integration Test ===" -ForegroundColor Cyan
Write-Host "Duration: $Duration seconds" -ForegroundColor Gray
Write-Host ""

# 1. Start OSC sniffer
Write-Host "[1/4] Starting OSC sniffer on port 7002..." -ForegroundColor Green
$snifferJob = Start-Job -ScriptBlock {
    param($root)
    Set-Location $root
    python tests/osc-sniffer.py 7002
} -ArgumentList $root

# 2. Start mock LSL generator
Write-Host "[2/4] Starting mock LSL generator (3 devices)..." -ForegroundColor Green
$mockJob = Start-Job -ScriptBlock {
    param($root)
    Set-Location $root
    python tests/lsl-mock-generator.py
} -ArgumentList $root

# Give LSL time to advertise
Start-Sleep 3

# 3. Start DSP Engine
Write-Host "[3/4] Starting DSP Engine..." -ForegroundColor Green
$dspJob = Start-Job -ScriptBlock {
    param($root)
    Set-Location $root
    $env:DSP_CONFIG = "config.json"
    python src/main.py
} -ArgumentList $root

# 4. Wait
Write-Host "[4/4] Running for $Duration seconds..." -ForegroundColor Green
$barWidth = 40
for ($i = 0; $i -lt $Duration; $i++) {
    $percent = [math]::Floor(($i / $Duration) * 100)
    $filled = [math]::Floor(($i / $Duration) * $barWidth)
    $empty = $barWidth - $filled
    $bar = "█" * $filled + "░" * $empty
    Write-Host -NoNewline "`r[$bar] $percent% ($i/$Duration s)"
    Start-Sleep 1
}
Write-Host ""

# Stop jobs
Write-Host "`nStopping all processes..." -ForegroundColor Yellow
Stop-Job $dspJob -ErrorAction SilentlyContinue
Stop-Job $mockJob -ErrorAction SilentlyContinue
Stop-Job $snifferJob -ErrorAction SilentlyContinue

# Collect output
Write-Host "`n=== DSP Engine Output ===" -ForegroundColor Cyan
$dspOutput = Receive-Job $dspJob
$dspOutput | Select-Object -Last 30

Write-Host "`n=== OSC Sniffer Output ===" -ForegroundColor Cyan
$snifferOutput = Receive-Job $snifferJob
$snifferOutput | Select-Object -Last 40

# Check results
$bandpowerMessages = $snifferOutput | Where-Object { $_ -match "/neiry/\d+/(theta|alpha|beta|gamma)" }
$qualityMessages = $snifferOutput | Where-Object { $_ -match "/neiry/\d+/quality/" }

Write-Host "`n=== Test Results ===" -ForegroundColor Cyan
Write-Host "Bandpower messages received: $($bandpowerMessages.Count)" -ForegroundColor $(if ($bandpowerMessages.Count -gt 0) { "Green" } else { "Red" })
Write-Host "Quality messages received: $($qualityMessages.Count)" -ForegroundColor $(if ($qualityMessages.Count -gt 0) { "Green" } else { "Red" })

# Check recording
$latestSession = Get-ChildItem "var/data/sessions" -Directory -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 1
if ($latestSession) {
    $files = Get-ChildItem $latestSession.FullName
    Write-Host "Session recording: $($latestSession.Name)" -ForegroundColor Green
    Write-Host "Files: $($files.Name -join ', ')"
} else {
    Write-Host "No session recording found." -ForegroundColor Red
}

# Cleanup
Remove-Job $dspJob, $mockJob, $snifferJob -Force -ErrorAction SilentlyContinue

if (-not $KeepOutput) {
    # Optionally clean up test sessions
}

Write-Host "`nTest complete." -ForegroundColor Cyan
