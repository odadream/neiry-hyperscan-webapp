# Manual cycle close — counterpart to cycle-begin.ps1 / inline cycle wrapper
# in start-services.ps1. Stamps cycle.end into ui.jsonl, optionally runs the
# aggregator, and clears current.json.

[CmdletBinding()]
param(
    [switch]$NoReport,
    [switch]$Help
)

if ($Help) {
    Write-Host @'

Cycle end
=========
Closes the active cycle (var/logs/cycle/current.json), writes a cycle.end
marker into ui.jsonl, then runs scripts/cycle-report.ps1 unless -NoReport.

Usage:
    pwsh -NoProfile -File .\scripts\cycle-end.ps1 [-NoReport]

'@ -ForegroundColor Cyan
    exit 0
}

$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$current = Join-Path $root 'var\logs\cycle\current.json'

if (-not (Test-Path -LiteralPath $current)) {
    Write-Warning "No active cycle: $current not found."
    exit 0
}

try {
    $cur = Get-Content -LiteralPath $current -Raw | ConvertFrom-Json
} catch {
    Write-Error "Failed to parse $current : $_"
    exit 2
}

$runId = $cur.runId
$cycleDir = $cur.cycleDir

if ($runId -and (Test-Path -LiteralPath $cycleDir)) {
    $endLine = [ordered]@{
        ts = [int64]([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds())
        runId = $runId
        source = 'orchestrator'
        kind = 'cycle.end'
        step = $null
        data = @{ note = 'cycle-end.ps1' }
    } | ConvertTo-Json -Depth 4 -Compress
    Add-Content -LiteralPath (Join-Path $cycleDir 'ui.jsonl') -Value $endLine -Encoding utf8

    if (-not $NoReport) {
        $reportScript = Join-Path $root 'scripts\cycle-report.ps1'
        if (Test-Path -LiteralPath $reportScript) {
            Write-Host "[cycle] running cycle-report.ps1 ($runId)..." -ForegroundColor Cyan
            & pwsh -NoProfile -File $reportScript -RunId $runId
        } else {
            Write-Host "[cycle] $reportScript not found — skipping report." -ForegroundColor DarkYellow
        }
    }
}

Remove-Item -LiteralPath $current -Force -ErrorAction SilentlyContinue
Write-Host "[cycle] end runId=$runId" -ForegroundColor Green
