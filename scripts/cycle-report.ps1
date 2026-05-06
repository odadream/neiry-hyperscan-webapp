# Merge cycle artifacts (ui.jsonl, operator.jsonl, tagged gateway + bridge JSONL)
# into merged.jsonl + report.md for a single runId.

[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [string]$RunId,
    [switch]$OpenReport,
    [switch]$Help
)

if ($Help) {
    Write-Host @'

Cycle report
============
Usage:
    pwsh -NoProfile -File .\scripts\cycle-report.ps1 -RunId cycle-2026-05-04T12-00-00Z

Reads:
    var/logs/cycle/<RunId>/ui.jsonl
    var/logs/cycle/<RunId>/operator.jsonl
    var/logs/gateway/*.jsonl (lines tagged with this runId)
    var/logs/esp32-bridge/**/runtime.jsonl (lines tagged with this runId)

Writes:
    var/logs/cycle/<RunId>/merged.jsonl
    var/logs/cycle/<RunId>/report.md

'@ -ForegroundColor Cyan
    exit 0
}

$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$cycleDir = Join-Path $root "var\logs\cycle\$RunId"
if (-not (Test-Path -LiteralPath $cycleDir)) {
    Write-Error "Cycle dir not found: $cycleDir"
}

$runJsonPath = Join-Path $cycleDir 'run.json'
$manifest = $null
if (Test-Path -LiteralPath $runJsonPath) {
    $manifest = Get-Content -LiteralPath $runJsonPath -Raw | ConvertFrom-Json
}

function Read-JsonlLines([string]$path) {
    if (-not (Test-Path -LiteralPath $path)) { return @() }
    $lines = Get-Content -LiteralPath $path -Encoding utf8
    $out = [System.Collections.Generic.List[object]]::new()
    foreach ($line in $lines) {
        $t = $line.Trim()
        if (-not $t) { continue }
        try {
            $obj = $t | ConvertFrom-Json
            $out.Add($obj)
        } catch {
            # skip malformed
        }
    }
    return $out
}

$events = [System.Collections.Generic.List[hashtable]]::new()

function Add-Normalized($src, $kind, $ts, $step, $data, $rawType) {
    $h = [ordered]@{
        ts = [int64]$ts
        source = $src
        kind = $kind
        step = $step
        data = $data
        rawType = $rawType
    }
    $events.Add($h)
}

# --- ui.jsonl (already normalized in most cases) ---
$uiPath = Join-Path $cycleDir 'ui.jsonl'
foreach ($o in (Read-JsonlLines $uiPath)) {
    if ($null -eq $o.ts) { continue }
    $kind = if ($o.kind) { [string]$o.kind } else { 'unknown' }
    $src = if ($o.source) { [string]$o.source } else { 'dashboard' }
    $step = if ($o.PSObject.Properties['step'] -and $null -ne $o.step) { [string]$o.step } else { $null }
    $data = $null
    if ($o.PSObject.Properties['data'] -and $null -ne $o.data) {
        $data = $o.data | ConvertTo-Json -Depth 8 | ConvertFrom-Json
    }
    Add-Normalized $src $kind ([int64]$o.ts) $step $data $null
}

# --- operator.jsonl (CLI note.ps1) ---
$opPath = Join-Path $cycleDir 'operator.jsonl'
foreach ($o in (Read-JsonlLines $opPath)) {
    if ($null -eq $o.ts) { continue }
    $kind = if ($o.kind) { [string]$o.kind } else { 'operator.note' }
    $step = if ($o.PSObject.Properties['step'] -and $null -ne $o.step) { [string]$o.step } else { $null }
    $data = $null
    if ($o.PSObject.Properties['data']) { $data = $o.data | ConvertTo-Json -Depth 8 | ConvertFrom-Json }
    Add-Normalized 'operator' $kind ([int64]$o.ts) $step $data $null
}

# --- gateway health JSONL ---
$gwDir = Join-Path $root 'var\logs\gateway'
if (Test-Path -LiteralPath $gwDir) {
    Get-ChildItem -LiteralPath $gwDir -Filter '*.jsonl' -File -ErrorAction SilentlyContinue |
        Sort-Object LastWriteTime -Descending | Select-Object -First 3 | ForEach-Object {
        foreach ($line in (Get-Content -LiteralPath $_.FullName -Encoding utf8)) {
            $t = $line.Trim()
            if (-not $t) { continue }
            if ($t -notmatch [regex]::Escape($RunId)) { continue }
            try {
                $o = $t | ConvertFrom-Json
            } catch { continue }
            if ($o._meta -eq $true) { continue }
            $ts = if ($o.ts) { [int64]$o.ts } else { 0 }
            Add-Normalized 'gateway' 'gateway.health.v1' $ts $null ($o | ConvertTo-Json -Depth 12 | ConvertFrom-Json) 'gateway.health.v1'
        }
    }
}

# --- esp32-bridge runtime.jsonl ---
$brRoot = Join-Path $root 'var\logs\esp32-bridge'
if (Test-Path -LiteralPath $brRoot) {
    Get-ChildItem -LiteralPath $brRoot -Recurse -Filter 'runtime.jsonl' -File -ErrorAction SilentlyContinue |
        ForEach-Object {
        foreach ($line in (Get-Content -LiteralPath $_.FullName -Encoding utf8)) {
            $t = $line.Trim()
            if (-not $t) { continue }
            if ($t -notmatch [regex]::Escape($RunId)) { continue }
            try {
                $o = $t | ConvertFrom-Json
            } catch { continue }
            if ($o._meta -eq $true) { continue }
            $tsField = $o.ts
            $ts = 0
            if ($tsField -is [double] -or $tsField -is [long] -or $tsField -is [int]) {
                $ts = [int64]$tsField
            } elseif ($tsField -is [string]) {
                try { $ts = [int64]([DateTimeOffset]::Parse($tsField).ToUnixTimeMilliseconds()) } catch { $ts = 0 }
            }
            Add-Normalized 'bridge' ([string]$o.type) $ts $null ($o | ConvertTo-Json -Depth 10 | ConvertFrom-Json) ([string]$o.type)
        }
    }
}

$sorted = $events | Sort-Object { $_.ts }
$mergedPath = Join-Path $cycleDir 'merged.jsonl'
Remove-Item -LiteralPath $mergedPath -Force -ErrorAction SilentlyContinue
foreach ($e in $sorted) {
    $row = [ordered]@{
        ts = $e.ts
        source = $e.source
        kind = $e.kind
        step = $e.step
        data = $e.data
    }
    Add-Content -LiteralPath $mergedPath -Value (($row | ConvertTo-Json -Depth 12 -Compress)) -Encoding utf8
}

# --- Latency: command.dispatched (dashboard) + command.ack (gateway) by id ---
$disp = @{}
foreach ($e in $sorted) {
    if ($e.kind -eq 'command.dispatched' -and $e.data -and $e.data.id) {
        $disp[[string]$e.data.id] = $e
    }
}
$latRows = @()
foreach ($e in $sorted) {
    if ($e.kind -ne 'command.ack' -or -not $e.data) { continue }
    $id = [string]$e.data.id
    if (-not $id) { continue }
    $d = $disp[$id]
    if (-not $d) { continue }
    $sent = [int64]$d.data.sentAt
    $lat = [int64]$e.ts - $sent
    $latRows += [pscustomobject]@{
        id = $id
        scope = $d.data.scope
        action = $d.data.action
        latencyMs = $lat
        status = $e.data.status
    }
}

# --- Per-step notes ---
$steps = @('A1','A2','A3','A4','A5','A6','A7','A8','B1','B2','B3','B4','B5','B6','B7','B8','B9','B10','misc')
$stepNotes = @{}
foreach ($s in $steps) { $stepNotes[$s] = [System.Collections.Generic.List[string]]::new() }
foreach ($e in $sorted) {
    if ($e.kind -ne 'operator.note') { continue }
    $st = if ($e.step) { [string]$e.step } else { 'misc' }
    if (-not $stepNotes.ContainsKey($st)) { $st = 'misc' }
    $txt = ''
    if ($e.data -and $e.data.text) { $txt = [string]$e.data.text }
    $stepNotes[$st].Add("[$($e.source)] $txt")
}

# --- Heuristics ---
$issues = [System.Collections.Generic.List[string]]::new()
$timeouts = @($sorted | Where-Object { $_.kind -eq 'command.timeout' })
foreach ($t in $timeouts) {
    $issues.Add("command.timeout: $($t.data.scope).$($t.data.action) id=$($t.data.id)")
}

# --- report.md ---
$reportPath = Join-Path $cycleDir 'report.md'
$dur = ''
if ($manifest -and $manifest.startedAt) {
    try {
        $raw = $manifest.startedAt
        $start = if ($raw -is [DateTimeOffset]) {
            [DateTimeOffset]$raw
        }
        elseif ($raw -is [DateTime]) {
            $dt = [DateTime]$raw
            if ($dt.Kind -eq [DateTimeKind]::Unspecified) {
                [DateTimeOffset]::SpecifyKind($dt, [DateTimeKind]::Utc)
            }
            else {
                [DateTimeOffset]$dt
            }
        }
        else {
            [DateTimeOffset]::Parse(
                [string]$raw,
                [System.Globalization.CultureInfo]::InvariantCulture,
                [System.Globalization.DateTimeStyles]::RoundtripKind)
        }
        $sec = ([DateTimeOffset]::UtcNow - $start).TotalSeconds
        if ($sec -lt 0) { $sec = 0 }
        $dur = '{0:F1}s' -f $sec
    } catch { }
}

$sb = [System.Text.StringBuilder]::new()
[void]$sb.AppendLine("# Cycle report: ``$RunId``")
[void]$sb.AppendLine('')
if ($manifest) {
    [void]$sb.AppendLine("## Manifest")
    [void]$sb.AppendLine('```json')
    [void]$sb.AppendLine(($manifest | ConvertTo-Json -Depth 8))
    [void]$sb.AppendLine('```')
    [void]$sb.AppendLine('')
}
[void]$sb.AppendLine("## Summary")
[void]$sb.AppendLine("- Merged events: $($sorted.Count)")
[void]$sb.AppendLine("- Command latency samples: $($latRows.Count)")
if ($dur) { [void]$sb.AppendLine("- Wall time since manifest.startedAt ≈ **$dur**") }
[void]$sb.AppendLine('')

[void]$sb.AppendLine('## Command latency')
if ($latRows.Count -eq 0) {
    [void]$sb.AppendLine('_No matched command.dispatched + command.ack pairs._')
} else {
    [void]$sb.AppendLine('| id | scope | action | latencyMs | status |')
    [void]$sb.AppendLine('|----|-------|--------|-----------|--------|')
    foreach ($r in $latRows) {
        [void]$sb.AppendLine("| $($r.id) | $($r.scope) | $($r.action) | $($r.latencyMs) | $($r.status) |")
    }
}
[void]$sb.AppendLine('')

[void]$sb.AppendLine('## Operator notes by step')
foreach ($s in $steps) {
    $lst = $stepNotes[$s]
    if ($lst.Count -eq 0) { continue }
    [void]$sb.AppendLine("### $s")
    foreach ($n in $lst) { [void]$sb.AppendLine("- $n") }
    [void]$sb.AppendLine('')
}

[void]$sb.AppendLine('## Heuristics / issues')
if ($issues.Count -eq 0) {
    [void]$sb.AppendLine('_None detected._')
} else {
    foreach ($i in $issues) { [void]$sb.AppendLine("- $i") }
}
[void]$sb.AppendLine('')
[void]$sb.AppendLine("## Files")
[void]$sb.AppendLine("- ``merged.jsonl`` — sorted union of all sources")
[void]$sb.AppendLine("- ``ui.jsonl`` — dashboard + orchestrator markers")
[void]$sb.AppendLine("- ``operator.jsonl`` — CLI ``note.ps1``")

$sb.ToString() | Set-Content -LiteralPath $reportPath -Encoding utf8

Write-Host "[cycle-report] wrote $mergedPath" -ForegroundColor Green
Write-Host "               $reportPath" -ForegroundColor Green

if ($OpenReport) {
    Start-Process notepad.exe $reportPath
}
