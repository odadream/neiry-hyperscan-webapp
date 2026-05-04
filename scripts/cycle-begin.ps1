# Manual cycle bootstrap — same effect as start-services.ps1's cycle wrapper,
# but without spawning services. Use when you want to start the operator log
# before pressing buttons (e.g. before A2..A4) or to scope a custom run inside
# an already-running stack.

[CmdletBinding()]
param(
    [string]$Tag = '',
    [switch]$Help
)

if ($Help) {
    Write-Host @'

Cycle begin
===========
Creates var/logs/cycle/<runId>/run.json and var/logs/cycle/current.json so
note.ps1 has a target. Does NOT start any services.

Usage:
    pwsh -NoProfile -File .\scripts\cycle-begin.ps1 [-Tag "esp3-fleet-test"]

End the cycle:
    pwsh -NoProfile -File .\scripts\cycle-end.ps1     # also runs cycle-report.ps1

'@ -ForegroundColor Cyan
    exit 0
}

$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$cycleRoot = Join-Path $root 'var\logs\cycle'
if (-not (Test-Path -LiteralPath $cycleRoot)) {
    New-Item -ItemType Directory -Path $cycleRoot -Force | Out-Null
}

$current = Join-Path $cycleRoot 'current.json'
if (Test-Path -LiteralPath $current) {
    Write-Warning "An active cycle already exists at $current — refusing to overwrite. Run cycle-end.ps1 first."
    exit 1
}

$runId = "cycle-$((Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH-mm-ssZ'))"
$cycleDir = Join-Path $cycleRoot $runId
New-Item -ItemType Directory -Path $cycleDir -Force | Out-Null

$manifest = [ordered]@{
    runId = $runId
    startedAt = (Get-Date).ToUniversalTime().ToString('o')
    tag = $Tag
    profile = @{ manual = $true }
    repoRoot = $root
}
$manifest | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath (Join-Path $cycleDir 'run.json') -Encoding utf8

$cur = [ordered]@{
    runId = $runId
    startedAt = $manifest.startedAt
    tag = $Tag
    cycleDir = $cycleDir
}
$cur | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath $current -Encoding utf8

Write-Host "[cycle] begin runId=$runId" -ForegroundColor Green
Write-Host "        dir=$cycleDir" -ForegroundColor DarkGray
Write-Host "        next: note.ps1 создаёт цикл сам при отсутствии current.json;" -ForegroundColor DarkGray
Write-Host "              start-services.ps1 (debug) сохранит этот runId, если не указан -NewCycle." -ForegroundColor DarkGray
