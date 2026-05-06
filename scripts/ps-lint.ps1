#Requires -Version 7.2
<#
.SYNOPSIS
    Run PSScriptAnalyzer across repo PowerShell scripts (excluding legacy/fixtures/vendor noise).

.PARAMETER RepoRoot
    Repository root (default: parent of scripts/).

.PARAMETER OutJson
    Optional path — write SAR-style JSON summary.

.PARAMETER TreatWarningsAsErrors
    Exit 1 if any Warning (default: only ParseError / Error severities).

.EXAMPLE
    pwsh -NoProfile -File .\scripts\ps-lint.ps1

.EXAMPLE
    pwsh -NoProfile -File .\scripts\ps-lint.ps1 -TreatWarningsAsErrors -OutJson .\var\temp\ps-lint.json
#>
param(
    [string]$RepoRoot = '',
    [string]$OutJson = '',
    [switch]$TreatWarningsAsErrors
)

$ErrorActionPreference = 'Stop'

if (-not [string]::IsNullOrWhiteSpace($RepoRoot)) {
    $RepoRoot = (Resolve-Path -LiteralPath $RepoRoot).Path
} else {
    $RepoRoot = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
}

function Test-PSScriptAnalyzerAvailable {
    if (Get-Command Invoke-ScriptAnalyzer -ErrorAction SilentlyContinue) {
        return $true
    }
    $mod = @(Get-Module -ListAvailable -Name PSScriptAnalyzer)
    return ($mod.Count -gt 0)
}

if (-not (Test-PSScriptAnalyzerAvailable)) {
    Write-Error @"
PSScriptAnalyzer is not installed.

  Install-Module PSScriptAnalyzer -Scope CurrentUser -Force -AllowClobber

Docs: docs/ops/powershell-lint.md
"@
    exit 3
}

Import-Module PSScriptAnalyzer -ErrorAction Stop

$settingsPath = Join-Path $RepoRoot 'PSScriptAnalyzerSettings.psd1'
if (-not (Test-Path -LiteralPath $settingsPath)) {
    throw "PSScriptAnalyzerSettings.psd1 missing at $settingsPath"
}

$excludePathRegex = '\\(\\\.git|node_modules|\\dist|\\build|\\out|\\fixtures)\\|\\scripts\\legacy\\|\\audit\\test\\fixtures\\'

$scanRoots = @(
    (Join-Path $RepoRoot 'scripts'),
    (Join-Path $RepoRoot 'apps\dsp-engine'),
    (Join-Path $RepoRoot 'apps\cli\src\tools')
)

$scannedFiles = @(
    foreach ($sr in @($scanRoots | Where-Object { Test-Path -LiteralPath $_ })) {
        Get-ChildItem -LiteralPath $sr -Filter '*.ps1' -Recurse -File -ErrorAction SilentlyContinue |
            Where-Object { $_.FullName -notmatch $excludePathRegex }
    }
) | Sort-Object FullName -Unique

$all = foreach ($sr in @($scanRoots | Where-Object { Test-Path -LiteralPath $_ })) {
    Invoke-ScriptAnalyzer -Path $sr -Recurse -Settings $settingsPath -ErrorAction Continue |
        Where-Object { $_.ScriptPath -and ($_.ScriptPath -notmatch $excludePathRegex) }
}

$fileCount = @($scannedFiles).Count

$blocks = @( $all | Where-Object { $_.Severity -eq 'ParseError' -or $_.Severity -eq 'Error' } )
$warns = @( $all | Where-Object { $_.Severity -eq 'Warning' } )
$infos = @( $all | Where-Object { $_.Severity -eq 'Information' } )

Write-Host ("[ps-lint] scannedFiles={0} issueRows={1} (error={2} warning={3} info={4})" -f @(
        $fileCount, @($all).Count,
        @($blocks).Count,
        @($warns).Count,
        @($infos).Count
    ))

foreach ($x in @(($blocks + $warns) | Sort-Object Severity, RuleName)) {
    $rel = ''
    try {
        $rel = $x.ScriptPath.Replace($RepoRoot + [IO.Path]::DirectorySeparatorChar, '').Replace('\', '/')
    } catch {}
    $msg = (($x.Message -replace '\s+', ' '))
    $clip = [Math]::Min(160, [Math]::Max(0, $msg.Length))
    if ($clip -eq 0) { $txt = '' } else { $txt = $msg.Substring(0, $clip) }
    Write-Host ("  [{0}] {1}:{2} Rule={3} {4}" -f @(
            $x.Severity, $rel, [int]$x.Line, [string]$x.RuleName, $txt
        )) -ForegroundColor $(if ($x.Severity -in @('ParseError', 'Error')) { 'Red' } elseif ($x.Severity -eq 'Warning') { 'Yellow' } else { 'Gray' })
}

if (-not [string]::IsNullOrWhiteSpace($OutJson)) {
    $rootPrefix = $RepoRoot + [IO.Path]::DirectorySeparatorChar
    $export = @($all | ForEach-Object {
            $sp = [string]$_.ScriptPath
            if ($sp.StartsWith($rootPrefix)) {
                $relJson = $sp.Substring($rootPrefix.Length).Replace('\', '/')
            } else {
                $relJson = $sp.Replace('\', '/')
            }
            @{
                severity   = [string]$_.Severity
                ruleName   = [string]$_.RuleName
                scriptPath = $relJson
                line       = [int]$_.Line
                column     = [int]$_.Column
                message    = [string]$_.Message
            }
        })
    $dest = $OutJson
    $pd = Split-Path -Parent $dest
    if ($pd -and -not (Test-Path -LiteralPath $pd)) {
        New-Item -ItemType Directory -Force -Path $pd | Out-Null
    }
    @($export) | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath $dest -Encoding utf8
}

$mustFail = @($blocks).Count -gt 0
if ($TreatWarningsAsErrors -and @($warns).Count -gt 0) { $mustFail = $true }

if ($mustFail) {
    exit 1
}
exit 0
