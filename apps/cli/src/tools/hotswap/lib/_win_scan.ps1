$adapters = Get-PnpDevice -Class Bluetooth | Where-Object { $_.InstanceId -match 'VID_8087|VID_0BDA|VID_0B05' } | Select-Object Name, Status, InstanceId
$result = @()
foreach ($a in $adapters) {
    if ($a.InstanceId -match 'VID_([0-9A-F]{4})[&_]PID_([0-9A-F]{4})') {
        $vidpid = $matches[1].ToLower() + ":" + $matches[2].ToLower()
        $result += $a.Name + "|" + $a.Status + "|" + $vidpid
    }
}
$result -join "`n"
