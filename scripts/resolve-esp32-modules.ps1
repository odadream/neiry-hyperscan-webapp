#Requires -Version 7.2
<#
.SYNOPSIS
    Resolve current COM ports to lab labels (E1, E2, ...) using esptool MAC reads.

.DESCRIPTION
    For each input COM port:
        1. Run `python -m esptool --port COMx read_mac` (IDF Python ships esptool).
        2. Look the BASE MAC up in docs/devices/esp32-edge-registry.json.
        3. Build a profile entry { id = label, serial = COMx, ... }.

    Writes the result to var/temp/esp32-modules.json (or -ProfileOut).
    Fails loudly if any present MAC is missing from the registry — the operator
    is expected to add a new entry to the registry first.

    See docs/ops/esp32-edge-registry.md for the full runbook.

.PARAMETER Ports
    Explicit list of COM ports (e.g. -Ports COM4,COM5,COM8). When omitted, the
    script enumerates all serial ports on the host.

.PARAMETER RegistryPath
    Path to the registry JSON. Defaults to docs/devices/esp32-edge-registry.json.

.PARAMETER ProfileOut
    Path where the generated profile is written. Defaults to var/temp/esp32-modules.json.

.PARAMETER RelayBasePort
    First TCP port for serial-relay.py. Subsequent modules get +1 each.
    Default 5570 (5555-5559 often collide with other local services on Windows).

.PARAMETER ControlBasePort
    First HTTP control port for esp32-bridge. Default 18777.

.PARAMETER MaxDevicesPerEdge
    Default ESP32_MAX_DEVICES per module. Default 3.

.PARAMETER GatewayUrl
    Gateway WS URL for each module. Default ws://127.0.0.1:8081.

.PARAMETER PythonExe
    Override the python.exe used to invoke esptool. Default = first python on PATH.

.PARAMETER DryRun
    Print the resolved mapping but do NOT touch the profile file.

.PARAMETER Labels
    Only include these lab labels in the profile (e.g. E1,E2). Every label must
    be present among the connected boards; extra boards on other COMs are ignored
    as long as they resolve to known registry MACs (otherwise unknown MAC still fails).

.EXAMPLE
    pwsh -NoProfile -File .\scripts\resolve-esp32-modules.ps1

.EXAMPLE
    pwsh -NoProfile -File .\scripts\resolve-esp32-modules.ps1 -Ports COM4,COM5 -DryRun

.EXAMPLE
    pwsh -NoProfile -File .\scripts\resolve-esp32-modules.ps1 -Labels E1,E2
#>
param(
    [string[]]$Ports,
    [string[]]$Labels,
    [string]$RegistryPath = (Join-Path $PSScriptRoot '..\docs\devices\esp32-edge-registry.json'),
    [string]$ProfileOut = (Join-Path $PSScriptRoot '..\var\temp\esp32-modules.json'),
    [int]$RelayBasePort = 5570,
    [int]$ControlBasePort = 18777,
    [int]$MaxDevicesPerEdge = 3,
    [string]$GatewayUrl = 'ws://127.0.0.1:8081',
    [string]$PythonExe,
    [switch]$DryRun
)

$ErrorActionPreference = 'Stop'

function Write-Info([string]$msg) { Write-Host "[resolve] $msg" }
function Write-Warn([string]$msg) { Write-Warning "[resolve] $msg" }

# ---------------------------------------------------------------------------
# Registry
# ---------------------------------------------------------------------------
if (-not (Test-Path -LiteralPath $RegistryPath)) {
    throw "Registry not found: $RegistryPath. See docs/ops/esp32-edge-registry.md."
}
$registryRaw = Get-Content -LiteralPath $RegistryPath -Raw | ConvertFrom-Json
if (-not $registryRaw.modules) {
    throw "Registry $RegistryPath has no 'modules' array."
}
$macToEntry = @{}
foreach ($entry in $registryRaw.modules) {
    if ($entry.baseMac) {
        $key = ([string]$entry.baseMac).ToLower()
        if ($macToEntry.ContainsKey($key)) {
            throw "Duplicate baseMac '$key' in registry (labels: $($macToEntry[$key].label), $($entry.label))."
        }
        $macToEntry[$key] = $entry
    }
}
Write-Info "Loaded $($registryRaw.modules.Count) registry entries; $($macToEntry.Count) with baseMac."

# ---------------------------------------------------------------------------
# Python + esptool
# ---------------------------------------------------------------------------
if (-not $PythonExe) {
    foreach ($cand in @('python.exe', 'python')) {
        $cmd = Get-Command $cand -ErrorAction SilentlyContinue
        if ($cmd -and $cmd.Source -and (Test-Path -LiteralPath $cmd.Source)) {
            $PythonExe = $cmd.Source
            break
        }
    }
}
if (-not $PythonExe) {
    throw 'python.exe not on PATH. Activate the IDF env first or pass -PythonExe.'
}
Write-Info "Python: $PythonExe"

# Quick check that esptool is importable; otherwise the per-port loop fails late.
$probe = & $PythonExe -c "import esptool, sys; sys.stdout.write(getattr(esptool,'__version__','?'))" 2>&1
if ($LASTEXITCODE -ne 0) {
    throw "esptool is not importable in $PythonExe ($probe). Use the IDF Python env or 'pip install esptool'."
}
Write-Info "esptool version: $probe"

# ---------------------------------------------------------------------------
# Port list
# ---------------------------------------------------------------------------
if (-not $Ports -or $Ports.Count -eq 0) {
    $Ports = @([System.IO.Ports.SerialPort]::GetPortNames() | Sort-Object -Unique)
}
if ($Ports.Count -eq 0) {
    throw 'No COM ports found. Plug in the ESP boards or pass -Ports.'
}
Write-Info "Ports to probe: $($Ports -join ', ')"

# ---------------------------------------------------------------------------
# read_mac per port
# ---------------------------------------------------------------------------
function Read-EspBaseMac([string]$ComPort) {
    $out = & $PythonExe -m esptool --port $ComPort read_mac 2>&1 | Out-String
    if ($LASTEXITCODE -ne 0) {
        return @{ ok = $false; error = "esptool exit $LASTEXITCODE"; raw = $out }
    }
    # Lines look like "BASE MAC: 3c:dc:75:82:1d:fc" (case can vary by version).
    # Must use BASE MAC line only — a plain "MAC:" line on ESP32-C5 can be 8 octets (EUI-64) and breaks 6-octet capture.
    $match = [regex]::Match($out, '(?im)^\s*BASE\s+MAC:\s*([0-9a-f]{2}(?::[0-9a-f]{2}){5})\s*$')
    if (-not $match.Success) {
        return @{ ok = $false; error = 'no MAC line in esptool output'; raw = $out }
    }
    return @{ ok = $true; mac = $match.Groups[1].Value.ToLower(); raw = $out }
}

$resolved = New-Object 'System.Collections.Generic.List[PSCustomObject]'
$unknown = New-Object 'System.Collections.Generic.List[PSCustomObject]'

foreach ($port in $Ports) {
    if ($port -notmatch '^COM\d+$') {
        Write-Warn "Skipping '$port' (not a COMn name)."
        continue
    }
    Write-Info "Reading MAC on $port..."
    $r = Read-EspBaseMac -ComPort $port
    if (-not $r.ok) {
        Write-Warn ("  $port -> $($r.error). Output tail:`n" + (($r.raw -split "`r?`n") | Select-Object -Last 3 | Out-String))
        $unknown.Add([PSCustomObject]@{ port = $port; mac = $null; reason = $r.error })
        continue
    }
    $entry = $macToEntry[$r.mac]
    if (-not $entry) {
        Write-Warn "  $port MAC $($r.mac) is NOT in registry."
        $unknown.Add([PSCustomObject]@{ port = $port; mac = $r.mac; reason = 'mac not in registry' })
        continue
    }
    Write-Info "  $port -> $($entry.label) (mac=$($r.mac))"
    $resolved.Add([PSCustomObject]@{ port = $port; mac = $r.mac; label = $entry.label; entry = $entry })
}

# ---------------------------------------------------------------------------
# Fail if anything could not be resolved (loud, with hint).
# ---------------------------------------------------------------------------
if ($unknown.Count -gt 0) {
    Write-Host ''
    Write-Host '[resolve] UNRESOLVED MODULES:' -ForegroundColor Red
    foreach ($u in $unknown) {
        $macStr = if ($u.mac) { $u.mac } else { '<no-mac>' }
        Write-Host "  $($u.port)  mac=$macStr  reason=$($u.reason)" -ForegroundColor Red
    }
    Write-Host ''
    Write-Host "Add the missing baseMac to $RegistryPath (label E1/E2/...)." -ForegroundColor Yellow
    Write-Host 'See docs/ops/esp32-edge-registry.md for the full procedure.' -ForegroundColor Yellow
    exit 1
}
if ($resolved.Count -eq 0) {
    Write-Warn 'No modules resolved. Nothing to write.'
    exit 1
}

# Dedup: same label twice (= same chip on two ports = USB ghost) is an error.
$grouped = $resolved | Group-Object -Property label | Where-Object { $_.Count -gt 1 }
if ($grouped) {
    foreach ($g in $grouped) {
        Write-Warn "Label $($g.Name) resolved on multiple ports: $($g.Group.port -join ', '). Pick one and replug the other."
    }
    exit 1
}

# ---------------------------------------------------------------------------
# Optional: subset of labels (e.g. 2-board profile while E3 stays connected)
# ---------------------------------------------------------------------------
$sortedAll = $resolved | Sort-Object -Property { $_.label }
$sorted = $sortedAll
if ($Labels -and $Labels.Count -gt 0) {
    $want = @($Labels | ForEach-Object { $_.Trim() } | Where-Object { $_ })
    $sorted = @($sortedAll | Where-Object { $want -contains $_.label })
    foreach ($w in $want) {
        if (-not ($sorted | Where-Object { $_.label -eq $w })) {
            $have = ($sortedAll | ForEach-Object { $_.label }) -join ', '
            Write-Error "[resolve] Label '$w' not found on any probed port. Present: $have. Check USB / registry."
            exit 1
        }
    }
    Write-Info "Filtered profile to labels: $($want -join ', ') (from $($sortedAll.Count) connected edge(s))."
}

# ---------------------------------------------------------------------------
# Build profile (id=label, serial=COMx). Sort by label for stable output.
# ---------------------------------------------------------------------------
$profile = @()
$slot = 0
foreach ($r in $sorted) {
    $profile += [PSCustomObject]@{
        id           = $r.label
        serial       = $r.port
        relayPort    = $RelayBasePort + $slot
        controlPort  = $ControlBasePort + $slot
        maxDevices   = $MaxDevicesPerEdge
        gatewayUrl   = $GatewayUrl
        baseMac      = $r.mac
    }
    $slot += 1
}

$json = $profile | ConvertTo-Json -Depth 6
if ($DryRun) {
    Write-Info '--- DRY RUN: profile would be ---'
    Write-Host $json
    exit 0
}

$profileDir = Split-Path -Parent $ProfileOut
if (-not (Test-Path -LiteralPath $profileDir)) {
    New-Item -ItemType Directory -Path $profileDir | Out-Null
}
if (Test-Path -LiteralPath $ProfileOut) {
    Copy-Item -LiteralPath $ProfileOut -Destination "$ProfileOut.bak" -Force
}
Set-Content -LiteralPath $ProfileOut -Value $json -Encoding utf8
Write-Info "Wrote $($profile.Count) module(s) to $ProfileOut"
Write-Info ('Mapping: ' + (($profile | ForEach-Object { "$($_.id)=$($_.serial)" }) -join ', '))
exit 0
