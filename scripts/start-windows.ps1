$ErrorActionPreference = 'Stop'
$projectRoot = (Resolve-Path -LiteralPath (Split-Path -Parent $PSScriptRoot)).Path
$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$principal = New-Object Security.Principal.WindowsPrincipal($identity)
$isAdministrator = $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)

if (-not $isAdministrator) {
    try {
        $powershellPath = Join-Path $PSHOME 'powershell.exe'
        $arguments = '-NoLogo -NoProfile -ExecutionPolicy Bypass -File "' + $PSCommandPath + '"'
        # Visible console is intentional for pairing codes and service errors.
        Start-Process -FilePath $powershellPath -ArgumentList $arguments -WorkingDirectory $projectRoot -Verb RunAs | Out-Null
        # The elevated console owns the service and reports its errors. Release
        # the bootstrap process so a double-clicked bat does not leave cmd open.
        exit 0
    } catch {
        Write-Host 'Administrator startup was cancelled or could not be launched.' -ForegroundColor Yellow
        exit 1
    }
}

try {
    Set-Location -LiteralPath $projectRoot
    $Host.UI.RawUI.WindowTitle = 'DevWisp - Administrator - 26546'
    $pnpm = Get-Command pnpm.cmd -ErrorAction SilentlyContinue
    $pnpmPath = if ($pnpm) { $pnpm.Source } else { Join-Path $env:APPDATA 'npm\pnpm.cmd' }
    if (-not (Test-Path -LiteralPath $pnpmPath)) { throw 'pnpm.cmd was not found. Install pnpm or add it to PATH.' }
    if (-not (Test-Path -LiteralPath (Join-Path $projectRoot 'package.json'))) { throw 'Project package.json was not found.' }
    $global:DevWispLaunchRoot = $projectRoot
    $global:DevWispPnpmPath = $pnpmPath
    function global:Restart-DevWisp {
        Set-Location -LiteralPath $global:DevWispLaunchRoot
        Write-Host 'Web: http://localhost:26546'
        $pythonPath = Join-Path $global:DevWispLaunchRoot '.venv/Scripts/python.exe'
        if (-not (Test-Path -LiteralPath $pythonPath)) { throw 'Project Python environment was not found.' }
        & $pythonPath (Join-Path $global:DevWispLaunchRoot 'scripts/windows-console.py') $global:DevWispPnpmPath
    }
    Restart-DevWisp
    if ($LASTEXITCODE -eq 0) { exit 0 }
    throw ('DevWisp console controller exited with code ' + $LASTEXITCODE)
} catch {
    Write-Host $_.Exception.Message -ForegroundColor Red
    Read-Host 'Startup failed. Press Enter to close'
    exit 1
}
