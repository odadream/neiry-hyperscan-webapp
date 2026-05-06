#Requires -Version 7.2
<#
.SYNOPSIS
    Merge headset MAC partition into var/temp/esp32-modules.json (ESP32_TARGET_MACS).

.DESCRIPTION
    Reads docs/devices/esp32-lab-headset-partition.json (or -PartitionPath) and sets
    targetMacs on each module whose id matches byEdgeLabel (E1, E2, ...).
    If byEdgeLabel[Ei] is missing or an empty array, targetMacs is cleared (empty string)
    so stale MACs are not left from a previous scenario (fleet standby via ESP32_FLEET_STANDBY).
    Backs up the profile to esp32-modules.json.bak-partition before overwrite.

.PARAMETER ProfilePath
    Fleet profile JSON. Default: var/temp/esp32-modules.json

.PARAMETER PartitionPath
    Partition JSON with byEdgeLabel -> array of MAC strings.

.EXAMPLE
    pwsh -NoProfile -File .\scripts\merge-esp32-target-partition.ps1
#>
param(
    [string]$ProfilePath = (Join-Path $PSScriptRoot '..\var\temp\esp32-modules.json'),
    [string]$PartitionPath = (Join-Path $PSScriptRoot '..\docs\devices\esp32-lab-headset-partition.json')
)

$ErrorActionPreference = 'Stop'

function Normalize-Mac([string]$mac) {
    $s = $mac.Trim().Replace('-', ':').ToLowerInvariant()
    $parts = $s -split ':'
    if ($parts.Count -ne 6) { throw "Bad MAC (need 6 octets): $mac" }
    return ($parts | ForEach-Object { '{0:x2}' -f [Convert]::ToInt32($_, 16) }) -join ':'
}

if (-not (Test-Path -LiteralPath $PartitionPath)) {
    throw "Partition file not found: $PartitionPath"
}
if (-not (Test-Path -LiteralPath $ProfilePath)) {
    throw "Profile not found: $ProfilePath — run resolve-esp32-modules.ps1 first."
}

$part = Get-Content -LiteralPath $PartitionPath -Raw | ConvertFrom-Json
if (-not $part.byEdgeLabel) {
    throw "Partition JSON must contain 'byEdgeLabel' object."
}

$mods = @(Get-Content -LiteralPath $ProfilePath -Raw | ConvertFrom-Json)
if ($mods.Count -eq 0) {
    throw "Profile has no modules: $ProfilePath"
}

$edge = $part.byEdgeLabel
foreach ($m in $mods) {
    $id = [string]$m.id
    $prop = $edge.PSObject.Properties[$id]
    if (-not $prop) {
        $m | Add-Member -NotePropertyName 'targetMacs' -NotePropertyValue '' -Force
        continue
    }
    $arr = @($prop.Value)
    if ($arr.Count -eq 0) {
        $m | Add-Member -NotePropertyName 'targetMacs' -NotePropertyValue '' -Force
        continue
    }
    $joined = ($arr | ForEach-Object { Normalize-Mac ([string]$_) }) -join ','
    $m | Add-Member -NotePropertyName 'targetMacs' -NotePropertyValue $joined -Force
}

$bak = "$ProfilePath.bak-partition"
Copy-Item -LiteralPath $ProfilePath -Destination $bak -Force
$json = $mods | ConvertTo-Json -Depth 8
Set-Content -LiteralPath $ProfilePath -Value $json -Encoding utf8

Write-Host "[merge-partition] Wrote targetMacs for fleet profile: $ProfilePath (backup: $bak)" -ForegroundColor Green
foreach ($m in $mods) {
    $tm = [string]$m.targetMacs
    if ($tm) {
        Write-Host "  $($m.id): $tm" -ForegroundColor DarkGray
    } else {
        Write-Host "  $($m.id): (empty — fleet standby)" -ForegroundColor DarkGray
    }
}
exit 0
