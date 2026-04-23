$dev = Get-PnpDevice -Class Bluetooth | Where-Object { $_.FriendlyName -eq 'Headband' }
if ($dev) {
    Write-Host ('Status: ' + $dev.Status)
    Write-Host ('InstanceId: ' + $dev.InstanceId)
} else {
    Write-Host 'Headband not found in PnP'
}
