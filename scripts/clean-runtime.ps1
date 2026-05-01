#Requires -Version 7.2
<#
.SYNOPSIS
    Reclaim disk space in var/ by deleting old runtime artefacts.

.DESCRIPTION
    Cleans up gitignored runtime data under var/:

      - var/logs/esp32-bridge/run_*           older than -KeepDays
      - var/logs/capsule_logs/*                older than -KeepDays
      - var/temp/*                             always (except .gitkeep)
      - var/data/session_*                     older than -KeepDays (only with -IncludeData)

    Defaults to a dry run if -DryRun is passed; otherwise it deletes.

.PARAMETER KeepDays
    Retention threshold in days. Items with LastWriteTime older than
    (now - KeepDays) are eligible for deletion. Default: 7.

.PARAMETER DryRun
    Print what would be deleted without touching anything.

.PARAMETER IncludeData
    Also clean var/data/session_* (EEG CSVs). Off by default to protect
    captured sessions.

.EXAMPLE
    pwsh -File .\scripts\clean-runtime.ps1 -DryRun
    pwsh -File .\scripts\clean-runtime.ps1 -KeepDays 7
    pwsh -File .\scripts\clean-runtime.ps1 -KeepDays 3 -IncludeData
#>
param(
    [int]$KeepDays = 7,
    [switch]$DryRun,
    [switch]$IncludeData
)

$ErrorActionPreference = 'Stop'

function Write-Info([string]$msg) {
    Write-Host "[clean-runtime] $msg"
}

$repoRoot = Split-Path -Parent $PSScriptRoot
$varRoot = Join-Path $repoRoot 'var'

if (-not (Test-Path -LiteralPath $varRoot)) {
    Write-Info "var/ does not exist at $varRoot — nothing to clean"
    exit 0
}

$cutoff = (Get-Date).AddDays(-1 * $KeepDays)
Write-Info ("retention cutoff: {0:yyyy-MM-dd HH:mm:ss} (KeepDays={1})" -f $cutoff, $KeepDays)
if ($DryRun) { Write-Info "DRY RUN — no files will be deleted" }

$totalBytes = 0L
$totalCount = 0

function Remove-MatchingDirs {
    param(
        [string]$Path,
        [string]$Pattern,
        [datetime]$Cutoff
    )
    if (-not (Test-Path -LiteralPath $Path)) { return }
    $items = Get-ChildItem -LiteralPath $Path -Directory -ErrorAction SilentlyContinue |
        Where-Object { $_.Name -like $Pattern -and $_.LastWriteTime -lt $Cutoff }
    foreach ($item in $items) {
        $size = (Get-ChildItem -LiteralPath $item.FullName -Recurse -File -ErrorAction SilentlyContinue |
            Measure-Object -Property Length -Sum).Sum
        if (-not $size) { $size = 0 }
        $script:totalBytes += [int64]$size
        $script:totalCount += 1
        Write-Info ("delete dir {0,10:N1} KB  {1}" -f ($size/1KB), $item.FullName)
        if (-not $DryRun) {
            Remove-Item -LiteralPath $item.FullName -Recurse -Force -ErrorAction SilentlyContinue
        }
    }
}

function Remove-TempContents {
    param([string]$Path)
    if (-not (Test-Path -LiteralPath $Path)) { return }
    $items = Get-ChildItem -LiteralPath $Path -Force -ErrorAction SilentlyContinue |
        Where-Object { $_.Name -ne '.gitkeep' }
    foreach ($item in $items) {
        if ($item.PSIsContainer) {
            $size = (Get-ChildItem -LiteralPath $item.FullName -Recurse -File -ErrorAction SilentlyContinue |
                Measure-Object -Property Length -Sum).Sum
        }
        else {
            $size = $item.Length
        }
        if (-not $size) { $size = 0 }
        $script:totalBytes += [int64]$size
        $script:totalCount += 1
        Write-Info ("delete tmp {0,10:N1} KB  {1}" -f ($size/1KB), $item.FullName)
        if (-not $DryRun) {
            Remove-Item -LiteralPath $item.FullName -Recurse -Force -ErrorAction SilentlyContinue
        }
    }
}

# var/logs/esp32-bridge/run_*
Remove-MatchingDirs -Path (Join-Path $varRoot 'logs/esp32-bridge') -Pattern 'run_*' -Cutoff $cutoff

# var/logs/capsule_logs/*
$capsuleRoot = Join-Path $varRoot 'logs/capsule_logs'
if (Test-Path -LiteralPath $capsuleRoot) {
    $capsuleItems = Get-ChildItem -LiteralPath $capsuleRoot -ErrorAction SilentlyContinue |
        Where-Object { $_.LastWriteTime -lt $cutoff }
    foreach ($item in $capsuleItems) {
        if ($item.PSIsContainer) {
            $size = (Get-ChildItem -LiteralPath $item.FullName -Recurse -File -ErrorAction SilentlyContinue |
                Measure-Object -Property Length -Sum).Sum
        }
        else {
            $size = $item.Length
        }
        if (-not $size) { $size = 0 }
        $totalBytes += [int64]$size
        $totalCount += 1
        Write-Info ("delete cap {0,10:N1} KB  {1}" -f ($size/1KB), $item.FullName)
        if (-not $DryRun) {
            Remove-Item -LiteralPath $item.FullName -Recurse -Force -ErrorAction SilentlyContinue
        }
    }
}

# var/temp/* (always)
Remove-TempContents -Path (Join-Path $varRoot 'temp')

# var/data/session_* (only with -IncludeData)
if ($IncludeData) {
    Remove-MatchingDirs -Path (Join-Path $varRoot 'data') -Pattern 'session_*' -Cutoff $cutoff
}
else {
    Write-Info "skipping var/data (use -IncludeData to include EEG sessions)"
}

Write-Info ("done — items: {0}, total: {1:N1} MB{2}" -f $totalCount, ($totalBytes/1MB), $(if ($DryRun) { ' (dry run)' } else { '' }))