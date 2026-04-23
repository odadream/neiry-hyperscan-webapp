# Check Bluetooth device status
Add-Type -AssemblyName System.Runtime.WindowsRuntime

$asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { 
    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and 
    $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' 
})[0]

function Await($WinRtTask, $ResultType) {
    $asTaskGeneric = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { 
        $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and 
        $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' 
    }
    $asTask = $asTaskGeneric.MakeGenericMethod($ResultType)
    $netTask = $asTask.Invoke($null, @($WinRtTask))
    $netTask.Wait(-1) | Out-Null
    return $netTask.Result
}

# Try to find headband by address
$address = 0xFCe327DF3461
$selector = [Windows.Devices.Bluetooth.BluetoothLEDevice]::GetDeviceSelectorFromBluetoothAddress($address)
$devices = Await ([Windows.Devices.Enumeration.DeviceInformation]::FindAllAsync($selector)) ([Windows.Devices.Enumeration.DeviceInformationCollection])

if ($devices.Count -gt 0) {
    $devInfo = $devices[0]
    Write-Host "Found device: $($devInfo.Name)"
    Write-Host "ID: $($devInfo.Id)"
    Write-Host "Paired: $($devInfo.Pairing.IsPaired)"
    
    $ble = Await ([Windows.Devices.Bluetooth.BluetoothLEDevice]::FromIdAsync($devInfo.Id)) ([Windows.Devices.Bluetooth.BluetoothLEDevice])
    Write-Host "ConnectionStatus: $($ble.ConnectionStatus)"
    
    if (-not $devInfo.Pairing.IsPaired) {
        Write-Host "Device is NOT paired. Attempting to pair..."
        $pairResult = Await ($devInfo.Pairing.PairAsync()) ([Windows.Devices.Enumeration.DevicePairingResult])
        Write-Host "Pair result: $($pairResult.Status)"
    }
} else {
    Write-Host "Device not found. It may need to be in pairing mode."
}
