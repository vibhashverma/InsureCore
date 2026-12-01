# Stops only the processes started by start-local.ps1 (tracked in .run\*.pid). Never touches other projects' processes.
$root = Split-Path -Parent $PSScriptRoot
Get-ChildItem (Join-Path $root '.run') -Filter *.pid -ErrorAction SilentlyContinue | ForEach-Object {
  $id = [int](Get-Content $_.FullName)
  try { taskkill /PID $id /T /F | Out-Null; Write-Host "stopped $($_.BaseName) ($id)" } catch {}
  Remove-Item $_.FullName
}
