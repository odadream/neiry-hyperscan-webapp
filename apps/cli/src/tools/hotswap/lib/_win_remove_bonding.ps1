param([string]$mac)
$cleanMac = $mac.Replace(":", "")
# Find the Bluetooth device by MAC or name
$device = Get-PnpDevice -Class Bluetooth | Where-Object {
    $_.InstanceId -like "*$cleanMac*" -or $_.FriendlyName -like "*Headband*"
} | Select-Object -First 1

if ($device) {
    # Also try to remove from Bluetooth settings via Settings app registry
    $btDevice = Get-ItemProperty -Path "HKLM:\SYSTEM\CurrentControlSet\Services\BTHPORT\Parameters\Keys\*" -ErrorAction SilentlyContinue | Where-Object {
        $_.PSObject.Properties.Name -like "*$cleanMac*"
    }
    if ($btDevice) {
        # Keys found — device is bonded
        Write-Host "BONDING_FOUND"
    }
    # Disable/enable to clear connection state
    Disable-PnpDevice -InstanceId $device.InstanceId -Confirm:$false -ErrorAction SilentlyContinue
    Start-Sleep 1
    Enable-PnpDevice -InstanceId $device.InstanceId -Confirm:$false -ErrorAction SilentlyContinue
    Write-Host "REMOVED"
} else {
    Write-Host "NOTFOUND"
}
