$ErrorActionPreference = 'Stop'
$port = if ($env:FONTCHECK_PORT) { [int]$env:FONTCHECK_PORT } else { 4320 }
$address = "http://127.0.0.1:$port"
$existing = $null
try { $existing = Invoke-RestMethod "$address/api/bootstrap" -TimeoutSec 2 } catch {}
if ($existing -and $existing.application -ne 'font-checker') { throw 'Port occupied by another application.' }
if ($existing -and $existing.version -ne '0.4.0') {
    $jobs = Invoke-RestMethod "$address/api/jobs" -TimeoutSec 3
    if (@($jobs | Where-Object { $_.status -eq 'running' }).Count -gt 0) { throw 'Finish the current recognition job, then launch the new version again.' }
    Invoke-RestMethod "$address/api/shutdown" -Method Post -ContentType 'application/json' -Headers @{'X-FontCheck-Token'=$existing.token} -Body '{}' | Out-Null
    Start-Sleep -Milliseconds 400
    $existing = $null
}
if (!$existing) {
    $candidates = @(
        (Join-Path $PSScriptRoot 'runtime\node.exe'),
        (Join-Path $env:USERPROFILE '.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe'),
        'C:\Program Files\nodejs\node.exe'
    )
    $command = Get-Command node.exe -ErrorAction SilentlyContinue
    if ($command) { $candidates += $command.Source }
    $runtime = $candidates | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
    if (!$runtime) { throw 'Node.js 22+ is required. Install it from https://nodejs.org and try again.' }
    $dataPath = Join-Path $PSScriptRoot 'data'
    New-Item -ItemType Directory -Path $dataPath -Force | Out-Null
    $serverPath = Join-Path $PSScriptRoot 'server.mjs'
    Start-Process -FilePath $runtime -ArgumentList @(('"' + $serverPath + '"')) -WorkingDirectory $PSScriptRoot -WindowStyle Hidden -RedirectStandardOutput (Join-Path $dataPath 'server.log') -RedirectStandardError (Join-Path $dataPath 'server-error.log') | Out-Null
    $ready = $false
    for ($attempt = 0; $attempt -lt 30; $attempt++) {
        try { $result = Invoke-RestMethod "$address/api/bootstrap" -TimeoutSec 1; if ($result.application -eq 'font-checker') { $ready = $true; break } } catch {}
        Start-Sleep -Milliseconds 200
    }
    if (!$ready) { throw 'The local service failed to start. See data/server-error.log.' }
}
$edgePaths = @('C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe', 'C:\Program Files\Microsoft\Edge\Application\msedge.exe')
$edgeApp = $edgePaths | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
if ($edgeApp) { Start-Process -FilePath $edgeApp -ArgumentList @("--app=$address", '--new-window') }
else { Start-Process $address }
