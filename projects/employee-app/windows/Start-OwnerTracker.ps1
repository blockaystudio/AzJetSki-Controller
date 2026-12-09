param([switch]$NoBrowser)
$ErrorActionPreference = 'Stop'
try {
    $app = Split-Path $PSScriptRoot -Parent
    $privateRoot = Join-Path $env:LOCALAPPDATA 'OwnerTrackerEmployeeTest'
    $runtime = Join-Path $privateRoot 'runtime'
    $portable = Join-Path $app 'portable-node\node.exe'
    $node = if (Test-Path $portable) { Get-Command $portable } else { Get-Command node.exe -ErrorAction SilentlyContinue }
    if (Test-Path $portable) { $env:PATH = (Split-Path $portable -Parent) + ';' + $env:PATH }
    if (-not $node) { throw 'Install Node.js 22 for Windows first: https://nodejs.org/dist/latest-v22.x/ (choose the Windows .msi installer), then run this launcher again.' }
    $version = (& $node.Source -p 'process.versions.node').Trim().Split('.')
    if ([int]$version[0] -ne 22 -or [int]$version[1] -lt 16) { throw 'This test release requires Node.js 22.16 or newer within version22. Install Node22, close this window, and run again.' }
    $releaseVersion = & $node.Source '-p' 'require(process.argv[1]).version' (Join-Path $app 'package.json')
    Write-Host ('Starting Owner Tracker Windows test update ' + $releaseVersion)
    if ([System.Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners() | Where-Object { $_.Port -eq 18879 }) { throw ('This update ' + $releaseVersion + ' has NOT started because port18879 is already in use. Close the OLD Owner Tracker server window, then run this NEW launcher again. Do not delete your data folder. Opening the existing browser page will still use the old running server.') }
    if (-not (Test-Path (Join-Path $app 'scripts\setup-employee-test.mjs'))) { throw 'Extract the entire ZIP first. Keep windows, src, public, scripts and package-lock.json in their supplied folders.' }
    Set-Location $app
    if (-not (Test-Path 'node_modules\sharp\package.json')) {
        Write-Host 'Installing locked app dependencies. Internet access is needed on first run.'
        & npm.cmd ci
        if ($LASTEXITCODE -ne 0) { throw 'Dependency installation failed. Check internet access and rerun. Existing test records have not been reset.' }
    }
    if (-not (Test-Path $privateRoot)) { New-Item -ItemType Directory -Path $privateRoot | Out-Null }
    $sid = [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value
    & icacls.exe $privateRoot /inheritance:r /grant:r "*${sid}:(OI)(CI)F" '*S-1-5-18:(OI)(CI)F' | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'Unable to secure the private test-data directory.' }
    $existingRuntime = Test-Path $runtime
    if (-not $existingRuntime) {
        & $node.Source 'scripts\setup-employee-test.mjs' '--runtime-root' $runtime '--port' '18879'
        if ($LASTEXITCODE -ne 0) { throw 'Test setup failed. Preserve the private folder for diagnosis; the launcher will not reset existing records.' }
    }
    if (-not (Test-Path (Join-Path $runtime '.employee-test-runtime.json'))) { throw 'The existing data folder lacks its test marker. It will not be overwritten. Contact the developer.' }
    if ($existingRuntime) {
        Write-Host 'Preserving existing test records: creating an encrypted backup before startup.'
        & $node.Source 'deploy\employee-test-maintenance.mjs' 'backup' '--runtime-root' $runtime
        if ($LASTEXITCODE -ne 0) { throw 'Backup could not be created. Existing records were preserved; startup stopped for review.' }
    }
    Write-Host 'Starting TEST APP - NOT LIVE. Keep the server console open. Close it to stop.'
    $script = Join-Path $app 'scripts\start-employee-test.mjs'
    $process = Start-Process -FilePath $node.Source -ArgumentList @(('"' + $script + '"'), '--runtime-root', ('"' + $runtime + '"')) -WorkingDirectory $app -PassThru -NoNewWindow
    $ready = $false
    for ($i = 0; $i -lt 40; $i++) {
        Start-Sleep -Milliseconds 500
        $process.Refresh()
        if ($process.HasExited) { throw 'The test server exited. Read its console error. No data reset was attempted.' }
        try {
            $page = Invoke-WebRequest 'http://127.0.0.1:18879/employee.html' -UseBasicParsing -TimeoutSec 2
            if ($page.StatusCode -eq 200 -and $page.Content -match 'TEST APP') { $ready = $true; break }
        } catch {}
    }
    if (-not $ready) { throw 'Startup did not become ready. Inspect the server console before retrying.' }
    if (-not $NoBrowser) { Start-Process 'http://127.0.0.1:18879/employee.html' }
    Write-Host 'Private logins: use Open-Test-Logins.cmd. Do not share credentials.json.'
    Write-Host 'Leave THIS window open. Close it or press Ctrl+C to stop the local test server.'
    $process.WaitForExit()
    if ($process.ExitCode -ne 0) { throw 'The test server stopped with an error. Read the messages above; records have not been reset.' }
} catch {
    Write-Host $_.Exception.Message -ForegroundColor Red
    exit 1
}
