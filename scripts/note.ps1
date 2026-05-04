# Operator note helper — write a JSONL line into the active cycle's
# operator.jsonl. Pairs with start-services.ps1 (which creates the cycle dir
# + var/logs/cycle/current.json) and cycle-report.ps1 (which merges it).

[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [ValidatePattern('^([AB]\d{1,2}|misc|free)$')]
    [string]$Step,

    [Parameter(Mandatory = $true)]
    [string]$Text,

    [string]$Tags = '',
    [ValidateSet('info', 'warn', 'error')]
    [string]$Severity = 'info',
    [string]$Run = '',
    [switch]$NoAutoCycle,
    [switch]$Help
)

if ($Help) {
    Write-Host @'

Operator note helper
====================
Usage:
    pwsh -NoProfile -File .\scripts\note.ps1 -Step A5 -Text "..." [-Tags csv] [-Severity info|warn|error] [-Run <runId>] [-NoAutoCycle]

Steps:
    A1..A8    Cold-start steps (see docs/ops/system-cold-start-shutdown.md)
    B1..B10   Shutdown steps
    misc      Free-form note not tied to a step
    free      Same as misc

Default -Run: read from var/logs/cycle/current.json (set by start-services.ps1
or cycle-begin.ps1).

If current.json is missing, note.ps1 starts a manual cycle by calling
cycle-begin.ps1 (same as a pre-A1 operator log). Disable with -NoAutoCycle.

After that, start-services.ps1 (debug, without -NoCycle) reuses that runId unless
you pass -NewCycle on the launcher.

Output: var/logs/cycle/<runId>/operator.jsonl (one JSON line, ts in epoch ms).

Examples:
    pwsh -NoProfile -File .\scripts\note.ps1 -Step A5 -Text "ESP E2 blink red 5s" -Tags led-blink-red,esp-e2 -Severity warn
    pwsh -NoProfile -File .\scripts\note.ps1 -Step B8 -Text "headset 3 stuck solid green after stop"

'@ -ForegroundColor Cyan
    exit 0
}

$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$cycleRoot = Join-Path $root 'var\logs\cycle'
$current = Join-Path $cycleRoot 'current.json'

$runId = $Run
$cycleDir = $null
if (-not $runId) {
    if (-not (Test-Path -LiteralPath $current)) {
        if ($NoAutoCycle) {
            Write-Error "No active cycle: $current not found. Pass -Run <runId> or start a cycle via start-services.ps1 / cycle-begin.ps1, or omit -NoAutoCycle to auto-begin."
            exit 2
        }
        $beginScript = Join-Path $PSScriptRoot 'cycle-begin.ps1'
        if (-not (Test-Path -LiteralPath $beginScript)) {
            Write-Error "Missing $beginScript — cannot auto-begin cycle."
            exit 2
        }
        Write-Host "[note] No active cycle — running cycle-begin.ps1 …" -ForegroundColor Yellow
        & $beginScript
        if ($LASTEXITCODE -ne 0) {
            exit $LASTEXITCODE
        }
        if (-not (Test-Path -LiteralPath $current)) {
            Write-Error "cycle-begin did not create $current"
            exit 2
        }
    }
    try {
        $cur = Get-Content -LiteralPath $current -Raw | ConvertFrom-Json
        $runId = $cur.runId
        $cycleDir = $cur.cycleDir
    } catch {
        Write-Error "Failed to parse $current : $_"
        exit 2
    }
}
if (-not $cycleDir) {
    $cycleDir = Join-Path $cycleRoot $runId
}

if (-not (Test-Path -LiteralPath $cycleDir)) {
    New-Item -ItemType Directory -Path $cycleDir -Force | Out-Null
}

$tagList = @()
if ($Tags) {
    $tagList = @($Tags -split ',' | ForEach-Object { $_.Trim() } | Where-Object { $_ })
}

$line = [ordered]@{
    ts = [int64]([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds())
    runId = $runId
    source = 'operator'
    kind = 'operator.note'
    step = $Step
    data = [ordered]@{
        text = $Text
        tags = $tagList
        severity = $Severity
        host = $env:COMPUTERNAME
        user = $env:USERNAME
    }
} | ConvertTo-Json -Depth 6 -Compress

$opPath = Join-Path $cycleDir 'operator.jsonl'
Add-Content -LiteralPath $opPath -Value $line -Encoding utf8

Write-Host "[note] $Step ($Severity): $Text" -ForegroundColor Green
Write-Host "       -> $opPath" -ForegroundColor DarkGray
