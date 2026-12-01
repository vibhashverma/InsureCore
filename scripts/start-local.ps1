<#
 Starts the whole InsureCore stack on Windows WITHOUT Docker. Prerequisites: Node 20+, Python 3.11+, PostgreSQL (see docs).
 Usage:  powershell -ExecutionPolicy Bypass -File scripts\start-local.ps1 [-EmbeddedDb]
   -EmbeddedDb  start a private PostgreSQL on port 5439 (no install/password needed; npm package `embedded-postgres`)
 Ports (chosen to avoid common clashes): web 3100, api 4100, premium 8711, analytics 8712, db 5439 (embedded) / 5432 (installed).
#>
param([switch]$EmbeddedDb, [switch]$SkipBuild)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root
New-Item -ItemType Directory -Force .run | Out-Null

function Start-Svc($name, $dir, $file, $argList) {
  $log = Join-Path $root ".run\$name.log"
  $p = Start-Process -FilePath $file -ArgumentList $argList -WorkingDirectory (Join-Path $root $dir) -RedirectStandardOutput $log -RedirectStandardError "$log.err" -PassThru -WindowStyle Hidden
  Set-Content (Join-Path $root ".run\$name.pid") $p.Id
  Write-Host ("started {0,-10} pid {1}  log .run\{0}.log" -f $name, $p.Id)
}
function Wait-Url($url, $secs = 120) {
  $end = (Get-Date).AddSeconds($secs)
  while ((Get-Date) -lt $end) { try { if ((Invoke-WebRequest -UseBasicParsing $url -TimeoutSec 2).StatusCode -eq 200) { return } } catch {}; Start-Sleep -Milliseconds 500 }
  throw "timeout waiting for $url (see .run\*.log)"
}

if (-not (Test-Path node_modules)) { npm install }
if (-not (Test-Path .venv)) { python -m venv .venv; & .\.venv\Scripts\python.exe -m pip install -r apps\premium-service\requirements.txt -r apps\claims-analytics\requirements.txt }
$py = Join-Path $root '.venv\Scripts\python.exe'

if ($EmbeddedDb) { Start-Svc 'db' '.' 'node' 'scripts/db-embedded.mjs'; Start-Sleep 8 }

Push-Location apps\insurance-api
npx tsx src/cli.ts migrate
npx tsx src/cli.ts seed
Pop-Location

Start-Svc 'premium'   'apps\premium-service'  $py '-m uvicorn app.main:app --port 8711'
Start-Svc 'analytics' 'apps\claims-analytics'  $py '-m uvicorn app.main:app --port 8712'
Wait-Url 'http://127.0.0.1:8711/health'; Wait-Url 'http://127.0.0.1:8712/health'
Start-Svc 'api'    'apps\insurance-api' 'npx.cmd' 'tsx src/server.ts'
Start-Svc 'worker' 'apps\workers'       'npx.cmd' 'tsx src/index.ts'
Wait-Url 'http://127.0.0.1:4100/ready'
if (-not $SkipBuild -and -not (Test-Path apps\web\.next)) { Push-Location apps\web; npx next build; Pop-Location }
Start-Svc 'web' 'apps\web' 'npx.cmd' 'next start -p 3100'
Wait-Url 'http://127.0.0.1:3100/login'
Write-Host "`nInsureCore is up:  http://localhost:3100   (API http://localhost:4100/api/v1/openapi.json)"
Write-Host "Demo login: holder@insurecore.test / Demo#Pass2026   (see README for all roles)"
