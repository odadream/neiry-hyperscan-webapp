<#
.SYNOPSIS
    ESP-IDF v5.5 Environment Setup — deterministic, version-locked, self-contained.

.DESCRIPTION
    Sources this script into your PowerShell session (dot-source) to activate
    ESP-IDF v5.5 build environment without relying on fragile export.ps1 logic.

    Sets:
    - IDF_PATH          → C:\esp\v5.5\esp-idf
    - IDF_TOOLS_PATH    → C:\Users\daler\.espressif
    - ESP_ROM_ELF_DIR   → C:\Users\daler\.espressif\tools\esp-rom-elfs\20241011
    - PATH              → python env + ninja + cmake + toolchain + idf-exe

    Creates global function `idf` that proxies to idf.py via the correct Python.

.USAGE
    . .\scripts\esp-idf-env.ps1
    idf --version
    idf build
    idf -p COM4 flash
#>

$ErrorActionPreference = "Stop"

# --- pinned paths ---
$script:IdfRoot       = "C:\esp\v5.5\esp-idf"
$script:IdfToolsPath  = "C:\Users\daler\.espressif"
$script:PythonEnv     = "$IdfToolsPath\python_env\idf5.5_py3.12_env"
$script:PythonExe     = "$PythonEnv\Scripts\python.exe"
$script:NinjaDir      = "$IdfToolsPath\tools\ninja\1.12.1"
$script:CmakeDir      = "$IdfToolsPath\tools\cmake\3.30.2\bin"
$script:ToolchainDir  = "$IdfToolsPath\tools\riscv32-esp-elf\esp-14.2.0_20241119\riscv32-esp-elf\bin"
$script:IdfExeDir     = "$IdfToolsPath\tools\idf-exe\1.0.3"
$script:EspRomElfDir  = "$IdfToolsPath\tools\esp-rom-elfs\20241011"

# --- validate ---
$required = @($IdfRoot, $script:PythonExe, $script:NinjaDir, $script:CmakeDir, $script:ToolchainDir, $script:EspRomElfDir)
foreach ($p in $required) {
    if (-not (Test-Path $p)) {
        Write-Error "Missing required path: $p"
        return
    }
}

# --- env vars ---
$env:IDF_PATH            = $IdfRoot
$env:IDF_TOOLS_PATH      = $IdfToolsPath
$env:ESP_ROM_ELF_DIR     = $script:EspRomElfDir
$env:IDF_PYTHON_ENV_PATH = $script:PythonEnv

# --- PATH prepend ---
# Parentheses required: `$a + "\Scripts", $b` binds as `$a + ("\Scripts", $b)` and breaks PATH (space-joined garbage).
$prepend = @(
    ($script:PythonEnv + '\Scripts')
    $script:NinjaDir
    $script:CmakeDir
    $script:ToolchainDir
    $script:IdfExeDir
)
$env:PATH = (($prepend | Where-Object { $_ }) -join ';') + ';' + $env:PATH

# --- convenience function ---
function global:idf {
    & $script:PythonExe "$IdfRoot\tools\idf.py" @args
}

Write-Host "[ESP-IDF v5.5] Environment ready" -ForegroundColor Green
Write-Host "  IDF_PATH        = $env:IDF_PATH" -ForegroundColor DarkGray
Write-Host "  IDF_TOOLS_PATH  = $env:IDF_TOOLS_PATH" -ForegroundColor DarkGray
Write-Host "  ESP_ROM_ELF_DIR = $env:ESP_ROM_ELF_DIR" -ForegroundColor DarkGray
Write-Host "  Python          = $script:PythonExe" -ForegroundColor DarkGray
Write-Host "  Type 'idf --version' to verify" -ForegroundColor DarkGray
