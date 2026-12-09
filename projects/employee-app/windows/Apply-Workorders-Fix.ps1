$ErrorActionPreference = 'Stop'
try {
 Add-Type -AssemblyName System.Windows.Forms
 $choose = New-Object System.Windows.Forms.OpenFileDialog
 $choose.Title = 'Select Start-OwnerTracker.cmd in your extracted Owner Tracker windows folder'
 $choose.Filter = 'Owner Tracker launcher (Start-OwnerTracker.cmd)|Start-OwnerTracker.cmd'
 if ($choose.ShowDialog() -ne 'OK') { Write-Host 'Cancelled. No files changed.'; exit 0 }
 $app = Split-Path (Split-Path $choose.FileName -Parent) -Parent
 if (-not (Test-Path (Join-Path $app 'scripts\setup-employee-test.mjs'))) { throw 'That is not the extracted employee app. No files changed.' }
 $backup = Join-Path $app ('.updates\workorders-' + (Get-Date -Format 'yyyyMMdd-HHmmss'))
 New-Item -ItemType Directory -Path $backup -Force | Out-Null
 foreach ($name in @('index.html','legacy-bootstrap.js')) {
  $target = Join-Path $app ('public\' + $name)
  if (Test-Path $target) { Copy-Item -LiteralPath $target -Destination $backup }
  Copy-Item -LiteralPath (Join-Path $PSScriptRoot ('files\' + $name)) -Destination $target -Force
 }
 Write-Host 'Work Orders update applied. Your database, photos, signatures and passwords were not changed.' -ForegroundColor Green
 Write-Host 'Return to the app and press Ctrl+Shift+R. Keep the existing server window open.'
} catch { Write-Host $_.Exception.Message -ForegroundColor Red; exit 1 }
