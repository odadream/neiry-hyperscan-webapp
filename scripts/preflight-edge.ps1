#Requires -Version 7.2
<#
.SYNOPSIS
    Edge preflight: validate environment before starting esp32 multi-bridge.

.DESCRIPTION
    Checks the host is in a state where the orchestrator can launch cleanly:
        1. COM ports listed by the OS (informational).
        2. esp32-bridge `dist/index.js` exists (npm run build was run).
        3. python.exe resolvable for serial-relay.py.
        4. URL ACL for fleet HTTP port (default 18888) — informs about fallback.
        5. com-port-guard releases each profile COM (graceful drop of stale holders).

    Exit code:
        0 — all green
        1 — at least one critical step failed (dist missing, no python, COM held by external)

    Use as the first call in any E1/E2 runbook. See docs/ops/e2-edge-observability.md.

.PARAMETER ProfilePath
    JSON profile (same shape as for esp32-multi-bridge-orchestrator.ps1).

.PARAMETER FleetPort
    Fleet HTTP port to probe URL ACL for (default 18888).

.PARAMETER SkipComGuard
    Do not call com-port-guard.ps1 (only enumerate). Use when ports are
    expected to already be held by the orchestrator.

.PARAMETER NoAutoResolve
    Skip resolve-esp32-modules.ps1. Default behaviour is to regenerate the
    profile from the MAC registry before validating it.

.EXAMPLE
    pwsh -NoProfile -File .\scripts\preflight-edge.ps1 -ProfilePath .\var\temp\esp32-modules.json
#>
param(
    [string]$ProfilePath = (Join-Path (Join-Path (Join-Path (Join-Path $PSScriptRoot '..') 'var') 'temp') 'esp32-modules.json'),
    [int]$FleetPort = 18888,
    [switch]$SkipComGuard,
    [switch]$NoAutoResolve
)

$ErrorActionPreference = 'Continue'
$root = Resolve-Path (Join-Path $PSScriptRoot '..')
$results = New-Object 'System.Collections.Generic.List[PSCustomObject]'

function Add-Result([string]$check, [string]$status, [string]$detail) {
    $results.Add([PSCustomObject]@{ Check = $check; Status = $status; Detail = $detail })
}

# 0) Resolve COMs to lab labels via MAC registry (writes ProfilePath)
if (-not $NoAutoResolve) {
    $resolver = Join-Path $PSScriptRoot 'resolve-esp32-modules.ps1'
    if (Test-Path -LiteralPath $resolver) {
        $resolveOut = & pwsh -NoProfile -File $resolver -ProfileOut $ProfilePath 2>&1 | Out-String
        $rc = $LASTEXITCODE
        $tail = ($resolveOut -split "`r?`n" | Where-Object { $_ -ne '' } | Select-Object -Last 1).Trim()
        $status = if ($rc -eq 0) { 'PASS' } else { 'FAIL' }
        Add-Result 'resolve-esp32-modules' $status $tail
    } else {
        Add-Result 'resolve-esp32-modules' 'SKIP' "missing $resolver"
    }
} else {
    Add-Result 'resolve-esp32-modules' 'SKIP' '-NoAutoResolve set, profile reused as-is'
}

# 1) COM enumeration (informational)
$ports = @()
try { $ports = [System.IO.Ports.SerialPort]::GetPortNames() | Sort-Object -Unique } catch { }
Add-Result 'COM ports' 'INFO' (($ports -join ', ') | ForEach-Object { if ($_) { $_ } else { '<none>' } })

# 2) esp32-bridge dist
$dist = Join-Path $root 'apps\esp32-bridge\dist\index.js'
if (Test-Path -LiteralPath $dist) {
    $size = (Get-Item -LiteralPath $dist).Length
    Add-Result 'bridge dist/index.js' 'PASS' "$size bytes"
} else {
    Add-Result 'bridge dist/index.js' 'FAIL' "missing — run: cd apps\esp32-bridge && npm run build"
}

# 3) python resolvable
$py = $null
foreach ($cand in @('python.exe', 'python')) {
    $cmd = Get-Command $cand -ErrorAction SilentlyContinue
    if ($cmd -and $cmd.Source -and (Test-Path -LiteralPath $cmd.Source)) {
        $py = $cmd.Source
        break
    }
}
if ($py) {
    $ver = (& $py --version 2>&1 | Out-String).Trim()
    Add-Result 'python launcher' 'PASS' "$py ($ver)"
} else {
    Add-Result 'python launcher' 'FAIL' 'python.exe not on PATH — serial-relay.py will fail'
}

# 4) URL ACL for fleet port
$urlAclLine = $null
try {
    $aclOutput = & netsh http show urlacl 2>$null | Out-String
    foreach ($line in ($aclOutput -split "`n")) {
        if ($line -match "127\.0\.0\.1:$FleetPort/") { $urlAclLine = $line.Trim(); break }
    }
} catch { }
if ($urlAclLine) {
    Add-Result "URL ACL :$FleetPort" 'INFO' "reserved: $urlAclLine"
} else {
    Add-Result "URL ACL :$FleetPort" 'INFO' "no ACL — orchestrator will fall back to 18889..18892 if HttpListener.Start fails"
}

# 5) Profile + com-port-guard per module
if (Test-Path -LiteralPath $ProfilePath) {
    $modules = @((Get-Content -LiteralPath $ProfilePath -Raw) | ConvertFrom-Json)
    Add-Result 'profile' 'PASS' "$($modules.Count) module(s) in $ProfilePath"
    if (-not $SkipComGuard) {
        $guard = Join-Path $PSScriptRoot 'com-port-guard.ps1'
        foreach ($mod in $modules) {
            if ($mod.serial -notmatch '^COM\d+$') { continue }
            $guardOut = & pwsh -NoProfile -File $guard -Port $mod.serial -ControlPort $mod.controlPort 2>&1 | Out-String
            $rc = $LASTEXITCODE
            $tail = ($guardOut -split "`n" | Select-Object -Last 1).Trim()
            $status = if ($rc -eq 0) { 'PASS' } else { 'FAIL' }
            Add-Result "com-port-guard $($mod.serial)" $status $tail
        }
    } else {
        foreach ($mod in $modules) {
            if ($mod.serial -notmatch '^COM\d+$') { continue }
            Add-Result "com-port-guard $($mod.serial)" 'SKIP' 'SkipComGuard set'
        }
    }
} else {
    Add-Result 'profile' 'FAIL' "missing $ProfilePath — see docs/ops/examples/esp32-modules-2x.example.json"
}

# Render summary
$results | Format-Table -AutoSize | Out-String | Write-Host

$failed = $results | Where-Object { $_.Status -eq 'FAIL' }
if ($failed.Count -gt 0) {
    Write-Host "[preflight] $($failed.Count) FAIL — orchestrator will not start cleanly." -ForegroundColor Red
    exit 1
}
Write-Host "[preflight] OK" -ForegroundColor Green
exit 0
