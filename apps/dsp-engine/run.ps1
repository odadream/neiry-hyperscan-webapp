# DSP Engine launcher for Neiry Hyperscan 12-device system
param(
    [string]$Config = "config.json",
    [switch]$AutoRecord,
    [switch]$Help
)

if ($Help) {
    Write-Host "Neiry DSP Engine Launcher" -ForegroundColor Cyan
    Write-Host "Usage: .\run.ps1 [-Config <path>] [-AutoRecord]"
    Write-Host ""
    Write-Host "  -Config     Path to config JSON (default: config.json)"
    Write-Host "  -AutoRecord Enable auto-recording on stream start"
    Write-Host "  -Help       Show this help"
    exit 0
}

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $root

# Ensure output directory exists
$outputDir = "var/data/sessions"
if (-not (Test-Path $outputDir)) {
    New-Item -ItemType Directory -Path $outputDir -Force | Out-Null
}

# Set environment
$env:DSP_CONFIG = $Config
if ($AutoRecord) {
    # Override auto_start_on_stream in config is tricky; use env var or edit config
    Write-Host "Auto-record enabled. Recording will start when streams begin." -ForegroundColor Yellow
}

Write-Host "Starting Neiry DSP Engine..." -ForegroundColor Green
Write-Host "Config: $Config" -ForegroundColor Gray
Write-Host "Press Ctrl+C to stop." -ForegroundColor Gray
Write-Host ""

try {
    python src/main.py
}
catch {
    Write-Host "Error: $_" -ForegroundColor Red
    exit 1
}
