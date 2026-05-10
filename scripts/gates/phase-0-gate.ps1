# Phase 0 Gate — Foundation
# Validates: audit clean, neiry.ps1 exists, status works, 0 dirty files

param(
    [switch]$Strict
)

$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$fail = 0

function Gate-Step($name, $script) {
    Write-Host "[gate] $name ..." -NoNewline
    try {
        & $script
        Write-Host " OK" -ForegroundColor Green
    } catch {
        Write-Host " FAIL" -ForegroundColor Red
        Write-Host "       $_" -ForegroundColor DarkGray
        $script:fail++
    }
}

# 1. Audit static clean
Gate-Step "Audit static" {
    & pwsh -NoProfile -File (Join-Path $root 'scripts\audit.ps1') -StaticOnly
    if ($LASTEXITCODE -ne 0) { throw "audit exit $LASTEXITCODE" }
}

# 2. Audit live clean (if -Strict)
if ($Strict) {
    Gate-Step "Audit live" {
        & pwsh -NoProfile -File (Join-Path $root 'scripts\audit.ps1')
        if ($LASTEXITCODE -ne 0) { throw "live audit exit $LASTEXITCODE" }
    }
}

# 3. neiry.ps1 exists and parses
Gate-Step "neiry.ps1 syntax" {
    $path = Join-Path $root 'scripts\neiry.ps1'
    if (-not (Test-Path $path)) { throw "neiry.ps1 not found" }
    # Parse check
    $null = [System.Management.Automation.PSParser]::Tokenize((Get-Content $path -Raw), [ref]$null)
}

# 4. neiry.ps1 help works
Gate-Step "neiry.ps1 help" {
    $out = & pwsh -NoProfile -File (Join-Path $root 'scripts\neiry.ps1') help *>&1
    $txt = $out -join "`n"
    if ($txt -notmatch 'Neiry System Orchestrator') { throw "help output unexpected" }
}

# 5. neiry.ps1 status works (services off = expected)
Gate-Step "neiry.ps1 status" {
    $out = & pwsh -NoProfile -File (Join-Path $root 'scripts\neiry.ps1') status *>&1
    $txt = $out -join "`n"
    if ($txt -notmatch '\[OFF\]') { throw "status did not report [OFF]" }
}

# 6. Working tree clean
Gate-Step "Git clean" {
    Push-Location $root
    try {
        $status = git status --short
        if ($status) { throw "Dirty/untracked files:`n$status" }
    } finally { Pop-Location }
}

# 7. Branch is concert/v1
Gate-Step "Integration branch" {
    Push-Location $root
    try {
        $branch = git rev-parse --abbrev-ref HEAD
        if ($branch -ne 'concert/v1') { throw "On branch $branch, expected concert/v1" }
    } finally { Pop-Location }
}

# Result
Write-Host ''
if ($fail -eq 0) {
    Write-Host "PHASE 0 GATE PASSED" -ForegroundColor Green
    exit 0
} else {
    Write-Host "PHASE 0 GATE FAILED ($fail steps)" -ForegroundColor Red
    exit 1
}
