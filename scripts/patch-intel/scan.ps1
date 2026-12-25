param([Parameter(Mandatory)][string]$Citadel)
$ErrorActionPreference = 'Stop'
Push-Location (Join-Path $PSScriptRoot '../..')
try {
    & pnpm.cmd exec tsx scripts/patch-intel/run.ts $Citadel scan
    if ($LASTEXITCODE -ne 0) { throw 'Patch review incomplete. Previous reviews are unchanged.' }
} finally { Pop-Location }
