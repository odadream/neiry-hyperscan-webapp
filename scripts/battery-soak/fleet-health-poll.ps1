#Requires -Version 7.2
param(
    [Parameter(Mandatory)][string]$OutFile,
    [string]$FleetUrl = 'http://127.0.0.1:18888/health',
    [int]$IntervalSec = 60,
    [int]$MaxIterations = 0
)

$ErrorActionPreference = 'Stop'
$d = Split-Path -Parent $OutFile
if ($d -and -not (Test-Path -LiteralPath $d)) {
    New-Item -ItemType Directory -Path $d -Force | Out-Null
}

$n = 0
while ($true) {
    $n++
    $line = @{ iso = ([DateTimeOffset]::UtcNow.ToString('o')) }
    try {
        $line.health = Invoke-RestMethod -Uri $FleetUrl -TimeoutSec 20
        $line.ok = $true
    } catch {
        $line.ok = $false
        $line.error = $_.Exception.Message
    }
    Add-Content -LiteralPath $OutFile -Value ($line | ConvertTo-Json -Depth 12 -Compress) -Encoding utf8
    if ($MaxIterations -gt 0 -and $n -ge $MaxIterations) { break }
    Start-Sleep -Seconds $IntervalSec
}
