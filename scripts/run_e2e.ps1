$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
Set-Location $Root

$ApiPort = 18080
$WebPort = 15173
$env:VITE_API_TARGET = "http://127.0.0.1:$ApiPort"
$env:VITE_PORT = "$WebPort"
$env:E2E_BASE_URL = "http://127.0.0.1:$WebPort"

$apiProc = Start-Process -FilePath "$Root\.venv\Scripts\python.exe" `
  -ArgumentList "-m", "cyberhub_manager.presentation.api", "--mode", "demo", "--host", "127.0.0.1", "--port", "$ApiPort" `
  -WorkingDirectory $Root -PassThru -WindowStyle Hidden

$webProc = Start-Process -FilePath "cmd.exe" `
  -ArgumentList "/c", "npm --workspace @cyberhub/web exec -- vite --host 127.0.0.1 --port $WebPort --strictPort" `
  -WorkingDirectory $Root -PassThru -WindowStyle Hidden

try {
  $deadline = (Get-Date).AddSeconds(30)
  while ((Get-Date) -lt $deadline) {
    try {
      $h = Invoke-WebRequest -UseBasicParsing "http://127.0.0.1:$ApiPort/healthz/live" -TimeoutSec 2
      $w = Invoke-WebRequest -UseBasicParsing "http://127.0.0.1:$WebPort/" -TimeoutSec 2
      if ($h.StatusCode -eq 200 -and $w.StatusCode -eq 200) { break }
    } catch {
      Start-Sleep -Milliseconds 500
    }
  }
  npx playwright test
  exit $LASTEXITCODE
} finally {
  if ($webProc -and !$webProc.HasExited) {
    taskkill /PID $webProc.Id /T /F | Out-Null
  }
  if ($apiProc -and !$apiProc.HasExited) {
    taskkill /PID $apiProc.Id /T /F | Out-Null
  }
}
