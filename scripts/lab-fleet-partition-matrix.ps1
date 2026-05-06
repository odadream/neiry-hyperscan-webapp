#Requires -Version 7.2
<#
.SYNOPSIS
    Прогон сценариев партиции гарнитур по ESP: merge → оркестратор → fleet-observe → проверка _expect.

.DESCRIPTION
    Для каждого *.partition.json в каталоге: POST /shutdown, merge в esp32-modules.json,
    запуск esp32-multi-bridge-orchestrator.ps1 с -Duration, ожидание /health, сбор fleet-observe,
    сравнение поля _expect (если есть) с финальным GET /health.

.PARAMETER ScenarioDir
    Каталог с файлами *.partition.json (поле byEdgeLabel + опционально _expect).

.PARAMETER ProfilePath
    Профиль флота после merge. По умолчанию var/temp/esp32-modules.json

.PARAMETER FleetPort
    Порт fleet HTTP (оркестратор и curl).

.PARAMETER OrchDurationSec
    -Duration оркестратора; должен превышать ожидание health + observe + запас.

.PARAMETER HealthWaitSec
    Максимум секунд ожидания ok на /health после старта оркестратора.

.PARAMETER ObserveSec
    Длительность fleet-observe на сценарий.

.PARAMETER SkipObserve
    Не вызывать fleet-observe (только health один раз после ожидания).

.EXAMPLE
    pwsh -NoProfile -File .\scripts\lab-fleet-partition-matrix.ps1 -ScenarioDir .\docs\devices\esp32-lab-partition-scenarios
#>
param(
    [string]$ScenarioDir = '',
    [string]$ProfilePath = '',
    [int]$FleetPort = 18888,
    [int]$OrchDurationSec = 600,
    [int]$HealthWaitSec = 120,
    [int]$ObserveSec = 90,
    [int]$ObserveIntervalSec = 2,
    [switch]$SkipObserve,
    [switch]$Help
)

$ErrorActionPreference = 'Stop'

if ($Help) {
    Get-Help -Full $MyInvocation.MyCommand.Path
    exit 0
}

$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
if (-not $ScenarioDir) {
    $ScenarioDir = Join-Path $repoRoot 'docs\devices\esp32-lab-partition-scenarios'
}
$ScenarioDir = [System.IO.Path]::GetFullPath($ScenarioDir)
if (-not $ProfilePath) {
    $ProfilePath = Join-Path $repoRoot 'var\temp\esp32-modules.json'
}
$ProfilePath = [System.IO.Path]::GetFullPath($ProfilePath)

$mergeScript = Join-Path $PSScriptRoot 'merge-esp32-target-partition.ps1'
$orchScript = Join-Path $PSScriptRoot 'esp32-multi-bridge-orchestrator.ps1'
$observeScript = Join-Path $PSScriptRoot 'fleet-observe.ps1'

foreach ($p in @($mergeScript, $orchScript, $observeScript)) {
    if (-not (Test-Path -LiteralPath $p)) { throw "Missing script: $p" }
}

$bridgeDist = Join-Path $repoRoot 'apps\esp32-bridge\dist\index.js'
if (-not (Test-Path -LiteralPath $bridgeDist)) {
    throw @"
esp32-bridge build missing: $bridgeDist
From repo root: cd apps\esp32-bridge && npm run build
"@
}
if (-not (Test-Path -LiteralPath $ProfilePath)) {
    throw "Profile not found: $ProfilePath — run resolve-esp32-modules.ps1 first."
}

$profileMods = @(Get-Content -LiteralPath $ProfilePath -Raw -Encoding utf8 | ConvertFrom-Json)
$expectedModuleCount = $profileMods.Count
if ($expectedModuleCount -lt 1) {
    throw "Profile must list at least one ESP module: $ProfilePath"
}
if (-not (Test-Path -LiteralPath $ScenarioDir)) {
    throw "ScenarioDir not found: $ScenarioDir"
}

$FleetUrl = "http://127.0.0.1:$FleetPort"
$script:MatrixFleetBaseUrl = ''

$logFleetRoot = Join-Path (Join-Path $repoRoot 'var\logs\fleet') ''
New-Item -ItemType Directory -Force -Path $logFleetRoot | Out-Null
$runId = (Get-Date).ToString('yyyyMMdd-HHmmss')
$runDir = Join-Path $logFleetRoot "matrix-$runId"
New-Item -ItemType Directory -Force -Path $runDir | Out-Null

function Get-FleetHealthJson {
    param([string]$BaseUrl)
    if ([string]::IsNullOrWhiteSpace($BaseUrl)) { return $null }
    $b = $BaseUrl.TrimEnd('/')
    try {
        $raw = & curl.exe -sS --connect-timeout 3 -m 8 "$b/health" 2>$null
    } catch {
        return $null
    }
    if ([string]::IsNullOrWhiteSpace($raw)) { return $null }
    try { return $raw | ConvertFrom-Json } catch { return $null }
}

function Invoke-FleetShutdown {
    $bases = [System.Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
    if (-not [string]::IsNullOrWhiteSpace($script:MatrixFleetBaseUrl)) {
        [void]$bases.Add($script:MatrixFleetBaseUrl.TrimEnd('/'))
    }
    [void]$bases.Add($FleetUrl.TrimEnd('/'))
    foreach ($p in @(18888, 18889, 18890, 18891, 18892)) {
        [void]$bases.Add("http://127.0.0.1:$p")
    }
    foreach ($b in $bases) {
        try {
            $null = & curl.exe -sS -m 5 -X POST -d '' "$b/shutdown" 2>$null
        } catch {
        }
    }
    $script:MatrixFleetBaseUrl = ''
    Start-Sleep -Seconds 2
}

function Wait-FleetHealthReady {
    param(
        [int]$TimeoutSec,
        [int]$ExpectedModuleCount,
        [int]$PreferredPort
    )
    $candidatePorts = @($PreferredPort, 18888, 18889, 18890, 18891, 18892) | Select-Object -Unique
    $deadline = (Get-Date).AddSeconds($TimeoutSec)
    while ((Get-Date) -lt $deadline) {
        foreach ($p in $candidatePorts) {
            $base = "http://127.0.0.1:$p"
            $h = Get-FleetHealthJson -BaseUrl $base
            if ($null -eq $h) { continue }
            if ($null -eq $h.modules) { continue }
            $n = @($h.modules).Count
            if ($n -ge $ExpectedModuleCount) {
                $script:MatrixFleetBaseUrl = $base
                return $true
            }
        }
        Start-Sleep -Seconds 1
    }
    $script:MatrixFleetBaseUrl = ''
    return $false
}

function Test-ExpectAgainstHealth {
    param(
        [object]$Health,
        [object]$Expect
    )
    if ($null -eq $Expect) {
        return @{ pass = $true; msgs = @('no _expect') }
    }
    $msgs = [System.Collections.Generic.List[string]]::new()
    $pass = $true
    foreach ($prop in $Expect.PSObject.Properties) {
        $mid = [string]$prop.Name
        $exp = $prop.Value
        if ($null -eq $exp) { continue }
        $mod = @($Health.modules | Where-Object { $_.id -eq $mid })[0]
        if (-not $mod) {
            $pass = $false
            [void]$msgs.Add("expected module $mid missing in /health")
            continue
        }
        $st = $mod.status
        $connected = if ($st -and $null -ne $st.connected) { [int]$st.connected } else { 0 }
        $packets = if ($st -and $null -ne $st.packets) { [long]$st.packets } else { 0L }

        if ($null -ne $exp.minConnected) {
            $mn = [int]$exp.minConnected
            if ($connected -lt $mn) {
                $pass = $false
                [void]$msgs.Add("$mid connected=$connected < minConnected=$mn")
            }
        }
        if ($null -ne $exp.maxConnected) {
            $mx = [int]$exp.maxConnected
            if ($connected -gt $mx) {
                $pass = $false
                [void]$msgs.Add("$mid connected=$connected > maxConnected=$mx")
            }
        }
        if ($null -ne $exp.minPackets) {
            $mp = [long]$exp.minPackets
            if ($packets -lt $mp) {
                $pass = $false
                [void]$msgs.Add("$mid packets=$packets < minPackets=$mp")
            }
        }
    }
    return @{ pass = $pass; msgs = @($msgs) }
}

$scenarios = @(Get-ChildItem -LiteralPath $ScenarioDir -Filter '*.partition.json' -File | Sort-Object Name)
if ($scenarios.Count -eq 0) {
    throw "No *.partition.json under $ScenarioDir"
}

Write-Host "[matrix] Run id: $runId" -ForegroundColor Cyan
Write-Host "[matrix] Scenarios: $($scenarios.Count); output dir: $runDir" -ForegroundColor Cyan

$results = [System.Collections.Generic.List[object]]::new()
$anyFail = $false

foreach ($sc in $scenarios) {
    $label = $sc.BaseName
    Write-Host "`n========== SCENARIO: $label ==========" -ForegroundColor Magenta

    Invoke-FleetShutdown

    $scenarioObj = Get-Content -LiteralPath $sc.FullName -Raw -Encoding utf8 | ConvertFrom-Json
    $expect = $scenarioObj._expect

    Write-Host "[matrix] merge-partition <- $($sc.Name)" -ForegroundColor DarkCyan
    & pwsh -NoProfile -File $mergeScript -ProfilePath $ProfilePath -PartitionPath $sc.FullName
    if ($LASTEXITCODE -ne 0) {
        $anyFail = $true
        [void]$results.Add([ordered]@{ scenario = $label; pass = $false; error = "merge exit $LASTEXITCODE" })
        continue
    }

    $orchArgs = @(
        '-NoProfile'
        '-File'
        $orchScript
        '-ProfilePath'
        $ProfilePath
        '-FleetPort'
        "$FleetPort"
        '-Duration'
        "$OrchDurationSec"
    )
    Write-Host "[matrix] starting orchestrator (-Duration $OrchDurationSec s)..." -ForegroundColor DarkCyan
    $orchProc = Start-Process -FilePath (Get-Command pwsh).Source -ArgumentList $orchArgs `
        -WorkingDirectory $repoRoot -PassThru -WindowStyle Normal

    if (-not (Wait-FleetHealthReady -TimeoutSec $HealthWaitSec -ExpectedModuleCount $expectedModuleCount -PreferredPort $FleetPort)) {
        $anyFail = $true
        try { Invoke-FleetShutdown } catch { }
        try { Stop-Process -Id $orchProc.Id -Force -ErrorAction SilentlyContinue } catch { }
        [void]$results.Add([ordered]@{
                scenario = $label
                pass       = $false
                error      = "/health not ready within ${HealthWaitSec}s"
            })
        continue
    }

    $scenarioLogDir = Join-Path $runDir $label
    New-Item -ItemType Directory -Force -Path $scenarioLogDir | Out-Null

    $effectiveFleetUrl = $script:MatrixFleetBaseUrl
    if ([string]::IsNullOrWhiteSpace($effectiveFleetUrl)) {
        $effectiveFleetUrl = $FleetUrl
    }

    if (-not $SkipObserve -and $ObserveSec -gt 0) {
        Write-Host "[matrix] fleet-observe ${ObserveSec}s..." -ForegroundColor DarkCyan
        & pwsh -NoProfile -File $observeScript `
            -FleetUrl $effectiveFleetUrl `
            -IntervalSec $ObserveIntervalSec `
            -DurationSec $ObserveSec `
            -OutDir $scenarioLogDir
    }

    $health = Get-FleetHealthJson -BaseUrl $effectiveFleetUrl
    if ($null -eq $health -or $null -eq $health.modules) {
        $anyFail = $true
        [void]$results.Add([ordered]@{
                scenario = $label
                pass       = $false
                error      = 'final /health missing or invalid JSON'
            })
        Invoke-FleetShutdown
        try { Stop-Process -Id $orchProc.Id -Force -ErrorAction SilentlyContinue } catch { }
        continue
    }

    $chk = Test-ExpectAgainstHealth -Health $health -Expect $expect
    if (-not $chk.pass) {
        $anyFail = $true
        foreach ($m in $chk.msgs) { Write-Host "[matrix] FAIL: $m" -ForegroundColor Red }
    } else {
        foreach ($m in $chk.msgs) { Write-Host "[matrix] $($m -join '; ')" -ForegroundColor DarkGray }
    }

    [void]$results.Add([ordered]@{
            scenario = $label
            pass       = [bool]$chk.pass
            detail     = ($chk.msgs -join '; ')
        })

    Write-Host "[matrix] shutdown fleet..." -ForegroundColor DarkCyan
    Invoke-FleetShutdown
    try {
        Wait-Process -Id $orchProc.Id -TimeoutSec 20 -ErrorAction SilentlyContinue
    } catch { }
    try {
        Stop-Process -Id $orchProc.Id -Force -ErrorAction SilentlyContinue
    } catch { }
    Start-Sleep -Seconds 2
}

$summaryPath = Join-Path $runDir "matrix-summary-$runId.md"
$sb = [System.Text.StringBuilder]::new()
[void]$sb.AppendLine("# Fleet partition matrix run ``$runId``")
[void]$sb.AppendLine('')
[void]$sb.AppendLine('| Scenario | Pass | Detail |')
[void]$sb.AppendLine('|----------|------|--------|')
foreach ($r in $results) {
    $p = if ($r.pass) { 'yes' } else { 'no' }
    $err = [string]$r.error
    $det = [string]$r.detail
    $d = if ($err.Length -gt 0) { $err } elseif ($det.Length -gt 0) { $det } else { '' }
    $d = $d.Replace('|', '\|')
    [void]$sb.AppendLine("| $($r.scenario) | $p | $d |")
}
[void]$sb.AppendLine('')
[void]$sb.AppendLine("Artifacts: ``$runDir``")
Set-Content -LiteralPath $summaryPath -Value $sb.ToString() -Encoding utf8

Write-Host "`n[matrix] Summary → $summaryPath" -ForegroundColor Green
Get-Content -LiteralPath $summaryPath | Write-Host

exit $(if ($anyFail) { 1 } else { 0 })
