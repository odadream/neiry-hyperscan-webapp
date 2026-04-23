param([string]$mac)
$cleanMac = $mac.Replace(":", "")
$device = Get-PnpDevice | Where-Object { $_.InstanceId -like "*$cleanMac*" -or $_.FriendlyName -like "*Headband*" } | Select-Object -First 1
if ($device) {
    Disable-PnpDevice -InstanceId $device.InstanceId -Confirm:$false
    Start-Sleep 1
    Enable-PnpDevice -InstanceId $device.InstanceId -Confirm:$false
    Write-Host "RESET_OK"
} else {
    Write-Host "NOTFOUND"
}
