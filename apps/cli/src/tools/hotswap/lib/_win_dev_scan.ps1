$devices = Get-PnpDevice -Class Bluetooth | Where-Object { $_.FriendlyName -match '(?i)headband|neiry' } | Select-Object FriendlyName, InstanceId
foreach ($d in $devices) {
    $mac = ""
    if ($d.InstanceId -match 'DEV_([0-9A-F]{12})') {
        $m = $matches[1]
        $mac = $m.Substring(0,2) + ':' + $m.Substring(2,2) + ':' + $m.Substring(4,2) + ':' +
               $m.Substring(6,2) + ':' + $m.Substring(8,2) + ':' + $m.Substring(10,2)
    }
    $d.FriendlyName + "|" + $mac
}
