#Requires -Version 7.0
<#
.SYNOPSIS
  G-D D-8 gate: build Dashboard + optional Gateway v3 protocol smoke (requires running Gateway).

.DESCRIPTION
  - Runs `npm run build` in apps/dashboard
  - Optionally runs `node apps/gateway/tests/smoke_dashboard_v3_protocol.mjs` when -Smoke is passed
  - Use when Gateway is already up on port 8081 to validate WS contracts.

.EXAMPLE
  pwsh -NoProfile -File .\scripts\g-d-dashboard-gate.ps1
  pwsh -NoProfile -File .\scripts\g-d-dashboard-gate.ps1 -Smoke
#>
param(
    [switch] $Smoke
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

Write-Host '[g-d-gate] Building dashboard...'
Push-Location (Join-Path $root 'apps/dashboard')
try {
    npm run build
} finally {
    Pop-Location
}

if ($Smoke) {
    Write-Host '[g-d-gate] Running smoke_dashboard_v3_protocol (Gateway must be listening)...'
    node (Join-Path $root 'apps/gateway/tests/smoke_dashboard_v3_protocol.mjs')
}

Write-Host '[g-d-gate] Done.'
