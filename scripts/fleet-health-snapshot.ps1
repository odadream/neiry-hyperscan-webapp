#Requires -Version 7.2
param(
    [string]$FleetUrl = 'http://127.0.0.1:18888/health',
    [switch]$Quiet
)

$ErrorActionPreference = 'Stop'

try {
    $h = Invoke-RestMethod -Uri $FleetUrl -TimeoutSec 6
} catch {
    Write-Error $_
    exit 1
}

$sumConnected = ($h.modules | ForEach-Object { [int]$_.status.connected } | Measure-Object -Sum).Sum
$sumPackets = ($h.modules | ForEach-Object { [double]$_.status.packets } | Measure-Object -Sum).Sum
$line = "fleet.ok=$([bool]$h.ok) edges=$($h.modules.Count) connected_total=$sumConnected packet_sum_approx=$([int]$sumPackets)"
if ($Quiet) {
    Write-Output $line
} else {
    Write-Host $line
    foreach ($m in $h.modules) {
        $macs = @($m.status.connectedMacs)
        $macStr = if ($macs.Count -gt 0) { (' macs=' + ($macs -join ',')) } else { '' }
        Write-Host ("  $($m.id): conn={0} disc={1} pkt={2} silenceMs={3}{4}" -f @(
                $m.status.connected,
                $m.status.discovered,
                $m.status.packets,
                $m.status.silenceMs,
                $macStr))
    }
}

exit 0
