<#
.SYNOPSIS
    Comparative EEG test: SDK vs CLI vs ESP32 (sequential, same device).

.DESCRIPTION
    Runs each pipeline for the specified duration, records to CSV,
    then compares sample counts, gaps, and channel statistics.

    Because the Headband can only connect to ONE adapter at a time,
    pipelines are run SEQUENTIALLY with 5s cooldown between them.

.PARAMETER Duration
    Recording duration per pipeline in seconds (default: 30).

.PARAMETER OutDir
    Directory for output CSVs (default: var/data/comparison).

.PARAMETER DeviceMac
    Target device MAC for CLI/ESP32 (default: auto-detect).

.PARAMETER SkipSdk
    Skip SDK test (e.g. if SDK DLL not available).

.PARAMETER SkipCli
    Skip CLI test.

.PARAMETER SkipEsp
    Skip ESP32 test.

.PARAMETER CompareOnly
    Skip recording, only run comparison on existing CSVs.

.EXAMPLE
    .\scripts\run-comparison-test.ps1 -Duration 60
    .\scripts\run-comparison-test.ps1 -Duration 120 -SkipEsp
    .\scripts\run-comparison-test.ps1 -CompareOnly -OutDir var/data/comparison
#>
param(
    [int]$Duration = 30,
    [string]$OutDir = "var/data/comparison",
    [string]$DeviceMac = "",
    [switch]$SkipSdk,
    [switch]$SkipCli,
    [switch]$SkipEsp,
    [switch]$CompareOnly
)

$ErrorActionPreference = "Stop"
$outDir = Resolve-Path $OutDir -ErrorAction SilentlyContinue
if (-not $outDir) {
    New-Item -ItemType Directory -Path $OutDir -Force | Out-Null
    $outDir = Resolve-Path $OutDir
}

$ts = Get-Date -Format "yyyyMMdd_HHmmss"
$results = @()

function Wait-ForFile($path, $timeoutSec = 10) {
    $t0 = Get-Date
    while (-not (Test-Path $path)) {
        Start-Sleep -Milliseconds 200
        if (((Get-Date) - $t0).TotalSeconds -gt $timeoutSec) {
            throw "Timeout waiting for file: $path"
        }
    }
}

function Wait-Cooldown($seconds = 5) {
    Write-Host "[TEST] Cooling down for ${seconds}s..." -ForegroundColor DarkGray
    Start-Sleep -Seconds $seconds
}

# ===== 1. SDK Test =====
if (-not $SkipSdk -and -not $CompareOnly) {
    Write-Host "`n========== SDK TEST ==========" -ForegroundColor Cyan
    $sdkOut = Join-Path $outDir "sdk_${Duration}s_${ts}.csv"

    $sdkScript = "apps/cli/src/tools/validation/sdk-eeg-recorder.py"
    if (Test-Path $sdkScript) {
        try {
            python $sdkScript --duration $Duration --out $sdkOut --bipolar
            $results += @{ Label = "SDK"; Path = $sdkOut }
        } catch {
            Write-Warning "SDK test failed: $_"
        }
    } else {
        Write-Warning "SDK recorder not found at $sdkScript"
    }
    Wait-Cooldown 5
}

# ===== 2. CLI Test =====
if (-not $SkipCli -and -not $CompareOnly) {
    Write-Host "`n========== CLI TEST ==========" -ForegroundColor Cyan
    $cliOut = Join-Path $outDir "cli_${Duration}s_${ts}.csv"

    # Ensure no stale CLI processes
    $stale = Get-Process -Name "node" -ErrorAction SilentlyContinue | Where-Object {
        $_.CommandLine -like "*index.ts*" -or $_.CommandLine -like "*tsx*"
    }
    if ($stale) {
        Write-Host "[TEST] Killing stale node processes..." -ForegroundColor Yellow
        $stale | Stop-Process -Force
        Start-Sleep -Seconds 2
    }

    # Start CLI in background
    $cliArgs = @("src/core/index.ts", "--auto", "--max-devices", "1", "--duration", $Duration)
    if ($DeviceMac) {
        $cliArgs += @("--device", $DeviceMac)
    }

    Write-Host "[TEST] Starting CLI: npx tsx $($cliArgs -join ' ')"
    $cliJob = Start-Job -ScriptBlock {
        param($cwd, $argsArr)
        Set-Location $cwd
        & npx tsx @argsArr
    } -ArgumentList (Get-Location), $cliArgs

    # Wait for LSL stream to appear
    Write-Host "[TEST] Waiting for CLI LSL stream..."
    $streamFound = $false
    $t0 = Get-Date
    while (-not $streamFound -and ((Get-Date) - $t0).TotalSeconds -lt 30) {
        try {
            $streams = python -c "import pylsl; s=pylsl.resolve_streams(1); print([x.name() for x in s])" 2>$null
            if ($streams -like "*Neiry*") {
                $streamFound = $true
                Write-Host "[TEST] LSL stream found: $streams"
            }
        } catch {}
        Start-Sleep -Seconds 1
    }

    if (-not $streamFound) {
        Write-Warning "LSL stream not found, CLI may have failed"
        Stop-Job $cliJob -ErrorAction SilentlyContinue
        Remove-Job $cliJob -ErrorAction SilentlyContinue
    } else {
        # Record LSL stream
        $recorder = "apps/cli/src/tools/validation/lsl-eeg-recorder.py"
        try {
            python $recorder --duration $Duration --out $cliOut --name "Neiry-Headband*"
            $results += @{ Label = "CLI"; Path = $cliOut }
        } catch {
            Write-Warning "CLI LSL recording failed: $_"
        }

        # Wait for CLI job to finish
        Wait-Job $cliJob -Timeout ($Duration + 30) | Out-Null
        Remove-Job $cliJob -ErrorAction SilentlyContinue
    }
    Wait-Cooldown 5
}

# ===== 3. ESP32 Test =====
if (-not $SkipEsp -and -not $CompareOnly) {
    Write-Host "`n========== ESP32 TEST ==========" -ForegroundColor Cyan
    $espOut = Join-Path $outDir "esp_${Duration}s_${ts}.csv"

    # Start bridge if not running
    $bridgeRunning = $false
    try {
        $resp = Invoke-RestMethod -Uri "http://localhost:18777/health" -TimeoutSec 2 -ErrorAction SilentlyContinue
        if ($resp.status -eq "ok") { $bridgeRunning = $true }
    } catch {}

    if (-not $bridgeRunning) {
        Write-Host "[TEST] Starting ESP32 bridge..."
        $bridgeJob = Start-Job -ScriptBlock {
            param($cwd)
            Set-Location $cwd
            Set-Location apps/esp32-bridge
            npm run dev
        } -ArgumentList (Get-Location)
        Start-Sleep -Seconds 5
    }

    # Connect via bridge HTTP API
    $targetMac = if ($DeviceMac) { $DeviceMac } else { "fc:e3:27:df:34:61" }
    try {
        $connectCmd = @{ id = "test-connect"; type = "device.connect"; deviceMac = $targetMac } | ConvertTo-Json
        Invoke-RestMethod -Uri "http://localhost:18777/command" -Method POST -Body $connectCmd -ContentType "application/json" | Out-Null
        Write-Host "[TEST] ESP32 connect sent for $targetMac"
        Start-Sleep -Seconds 3
    } catch {
        Write-Warning "ESP32 connect failed: $_"
    }

    # Record LSL stream from ESP32
    $recorder = "apps/cli/src/tools/validation/lsl-eeg-recorder.py"
    try {
        python $recorder --duration $Duration --out $espOut
        $results += @{ Label = "ESP32"; Path = $espOut }
    } catch {
        Write-Warning "ESP32 LSL recording failed: $_"
    }

    # Disconnect
    try {
        $disconnectCmd = @{ id = "test-disconnect"; type = "device.disconnect"; deviceMac = $targetMac } | ConvertTo-Json
        Invoke-RestMethod -Uri "http://localhost:18777/command" -Method POST -Body $disconnectCmd -ContentType "application/json" -ErrorAction SilentlyContinue | Out-Null
    } catch {}

    if ($bridgeJob) {
        Stop-Job $bridgeJob -ErrorAction SilentlyContinue
        Remove-Job $bridgeJob -ErrorAction SilentlyContinue
    }
}

# ===== Comparison =====
Write-Host "`n========== COMPARISON ==========" -ForegroundColor Green

$compareScript = "apps/cli/src/tools/validation/compare-eeg-csv.py"
if (-not (Test-Path $compareScript)) {
    Write-Error "Comparison script not found: $compareScript"
    exit 1
}

# Find existing CSVs if in compare-only mode
if ($CompareOnly) {
    $csvFiles = Get-ChildItem $outDir -Filter "*.csv" | Sort-Object Name
    foreach ($f in $csvFiles) {
        $label = if ($f.Name -like "sdk_*") { "SDK" } elseif ($f.Name -like "cli_*") { "CLI" } elseif ($f.Name -like "esp_*") { "ESP32" } else { "Unknown" }
        $results += @{ Label = $label; Path = $f.FullName }
    }
}

# Pairwise comparison
for ($i = 0; $i -lt $results.Count; $i++) {
    for ($j = $i + 1; $j -lt $results.Count; $j++) {
        $a = $results[$i]
        $b = $results[$j]
        Write-Host "`n--- $($a.Label) vs $($b.Label) ---" -ForegroundColor Yellow
        try {
            python $compareScript $a.Path $b.Path
        } catch {
            Write-Warning "Comparison failed: $_"
        }
    }
}

Write-Host "`n========== DONE ==========" -ForegroundColor Green
Write-Host "Results in: $outDir"
