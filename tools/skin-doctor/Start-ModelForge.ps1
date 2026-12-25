# Launch a local Windows build with the write-capable Model Forge tools enabled.
[CmdletBinding()]
param([string]$Executable = (Join-Path $PSScriptRoot '../../.local/forge-wardrobe-build/win-unpacked/Grimoire.exe'))

$ErrorActionPreference = 'Stop'
$exe = (Resolve-Path -LiteralPath $Executable).Path
if (Get-Process -Name Grimoire -ErrorAction SilentlyContinue) {
    throw 'Grimoire is already running. Quit it before starting the Model Forge session.'
}
$oldTools = $env:GRIMOIRE_MODEL_FORGE_MCP
$oldHidden = $env:GRIMOIRE_START_HIDDEN
try {
    $env:GRIMOIRE_MODEL_FORGE_MCP = '1'
    $env:GRIMOIRE_START_HIDDEN = '1'
    Start-Process -FilePath $exe -WorkingDirectory (Split-Path -LiteralPath $exe) -WindowStyle Hidden
} finally {
    $env:GRIMOIRE_MODEL_FORGE_MCP = $oldTools
    $env:GRIMOIRE_START_HIDDEN = $oldHidden
}
