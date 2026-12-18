param(
    [switch]$BuildFrontend,
    [switch]$SkipSmokeTest,
    [int]$SmokePort = 8080
)

$ErrorActionPreference = "Stop"

$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$backendDir = Split-Path -Parent $scriptDir
$repoRoot = Split-Path -Parent $backendDir
$frontendDist = Join-Path $repoRoot "frontend\dist"
$frontendIndex = Join-Path $frontendDist "index.html"
$specPath = Join-Path $backendDir "forgegravity.spec"
$exePath = Join-Path $backendDir "dist\forgegravity.exe"

if ($BuildFrontend -or -not (Test-Path $frontendIndex)) {
    if (-not $BuildFrontend) {
        Write-Host "frontend/dist/index.html not found — building frontend first..."
    }
    Push-Location $repoRoot
    try {
        npm --prefix frontend run build
        if ($LASTEXITCODE -ne 0) {
            throw "Frontend build failed with exit code $LASTEXITCODE"
        }
    } finally {
        Pop-Location
    }
}

$venvPyInstaller = Join-Path $backendDir ".venv\Scripts\pyinstaller.exe"
if (Test-Path $venvPyInstaller) {
    $pyInstaller = $venvPyInstaller
} else {
    $cmd = Get-Command pyinstaller -ErrorAction SilentlyContinue
    if (-not $cmd) {
        throw "PyInstaller not found. Install it with: uv pip install --python backend/.venv/Scripts/python.exe pyinstaller"
    }
    $pyInstaller = $cmd.Source
}

$venvPython = Join-Path $backendDir ".venv\Scripts\python.exe"
if (Test-Path $venvPython) {
    & $venvPython -c "import webview" 2>$null
    if ($LASTEXITCODE -ne 0) {
        Write-Warning "pywebview is not installed in backend/.venv (desktop window will fall back to browser). Install with: uv pip install --python backend/.venv/Scripts/python.exe pywebview pythonnet"
    }
}

Write-Host "Using PyInstaller: $pyInstaller"
Push-Location $backendDir
try {
    & $pyInstaller --clean --noconfirm $specPath
    if ($LASTEXITCODE -ne 0) {
        throw "PyInstaller build failed with exit code $LASTEXITCODE"
    }
} finally {
    Pop-Location
}

if (-not (Test-Path $exePath)) {
    throw "Expected output executable not found at $exePath"
}

$sizeMb = [math]::Round((Get-Item $exePath).Length / 1MB, 2)
Write-Host "Built successfully: $exePath ($sizeMb MB)"

if ($SkipSmokeTest) {
    exit 0
}

Write-Host "Running smoke test on http://127.0.0.1:$SmokePort ..."
$proc = $null
try {
    $proc = Start-Process -FilePath $exePath -ArgumentList @("--no-browser", "--port", "$SmokePort") -PassThru -WindowStyle Hidden
    Start-Sleep -Seconds 3

    $healthOk = $false
    for ($i = 0; $i -lt 24; $i++) {
        try {
            $resp = Invoke-WebRequest -Uri "http://127.0.0.1:$SmokePort/api/health" -UseBasicParsing -TimeoutSec 2
            if ($resp.StatusCode -eq 200) {
                $healthOk = $true
                Write-Host "GET /api/health -> 200 $($resp.Content)"
                break
            }
        } catch {
            Start-Sleep -Milliseconds 500
        }
    }

    if (-not $healthOk) {
        throw "Smoke test failed: /api/health did not return 200 within 15 seconds."
    }

    $spaResp = Invoke-WebRequest -Uri "http://127.0.0.1:$SmokePort/" -UseBasicParsing -TimeoutSec 5
    if ($spaResp.StatusCode -ne 200 -or $spaResp.Content -notmatch "<html|<!doctype html") {
        throw "Smoke test failed: GET / did not return SPA HTML."
    }
    Write-Host "GET / -> 200 (SPA HTML length: $($spaResp.Content.Length))"

    $bootResp = Invoke-RestMethod -Uri "http://127.0.0.1:$SmokePort/api/bootstrap" -TimeoutSec 5
    if (-not $bootResp.session_token) {
        throw "Smoke test failed: /api/bootstrap did not return session_token."
    }
    $ws = New-Object System.Net.WebSockets.ClientWebSocket
    $cts = New-Object System.Threading.CancellationTokenSource(5000)
    try {
        $ws.Options.SetRequestHeader("Origin", "http://127.0.0.1:$SmokePort")
        $wsUri = [System.Uri]"ws://127.0.0.1:$SmokePort/ws?token=$($bootResp.session_token)"
        $ws.ConnectAsync($wsUri, $cts.Token).GetAwaiter().GetResult()
        if ($ws.State -ne [System.Net.WebSockets.WebSocketState]::Open) {
            throw "Smoke test failed: WebSocket state is $($ws.State)."
        }
        Write-Host "WS /ws?token=<valid> (Origin: http://127.0.0.1:$SmokePort) -> OPEN"
        $ws.CloseAsync([System.Net.WebSockets.WebSocketCloseStatus]::NormalClosure, "ok", $cts.Token).GetAwaiter().GetResult()
    } finally {
        $ws.Dispose()
        $cts.Dispose()
    }

    $dataDir = Join-Path $env:APPDATA "Forgegravity"
    if (Test-Path $dataDir) {
        Write-Host "Data dir verified: $dataDir"
    } else {
        Write-Warning "Data dir not found at $dataDir"
    }
} finally {
    if ($proc -and -not $proc.HasExited) {
        Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue
        Wait-Process -Id $proc.Id -Timeout 5 -ErrorAction SilentlyContinue
    }
}
