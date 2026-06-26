# Starts Expo and opens the app on Android emulator/device.

function Test-PortAvailable([int]$Port) {
    try {
        $c = New-Object System.Net.Sockets.TcpClient
        $c.Connect('127.0.0.1', $Port)
        $c.Close()
        return $false
    } catch {
        return $true
    }
}

function Get-FreeExpoPort {
    param([int[]]$Candidates = @(8034, 8037, 8081, 8082, 8090))
    foreach ($p in $Candidates) {
        if (Test-PortAvailable $p) { return $p }
    }
    return 8090
}

function Get-LanIPv4 {
    $ip = Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
        Where-Object { $_.IPAddress -match '^192\.168\.' } |
        Select-Object -First 1 -ExpandProperty IPAddress
    if ($ip) { return $ip }
    return '127.0.0.1'
}

$sdk = $env:ANDROID_HOME
if (-not $sdk) { $sdk = Join-Path $env:LOCALAPPDATA "Android\Sdk" }
if (-not (Test-Path $sdk)) {
    Write-Host "Android SDK not found at $sdk. Finish Android Studio SDK setup first." -ForegroundColor Red
    exit 1
}

$env:ANDROID_HOME = $sdk
$env:ANDROID_SDK_ROOT = $sdk
$env:Path = "$sdk\platform-tools;$sdk\emulator;$env:Path"

$adb = Join-Path $sdk "platform-tools\adb.exe"
Write-Host "ANDROID_HOME=$sdk" -ForegroundColor Green

& $adb kill-server 2>$null | Out-Null
Start-Sleep -Milliseconds 500
& $adb start-server 2>$null | Out-Null

$raw = & $adb devices 2>&1
foreach ($line in $raw) {
    if ($line -match '^(?<id>\S+)\s+offline') {
        $id = $Matches['id']
        Write-Host "Removing offline device: $id" -ForegroundColor Yellow
        & $adb -s $id emu kill 2>$null | Out-Null
    }
}

Start-Sleep -Seconds 2
$online = @()
foreach ($line in (& $adb devices 2>&1)) {
    if ($line -match '^(?<id>\S+)\s+device\s*$') {
        $online += $Matches['id']
    }
}

if ($online.Count -eq 0) {
    $avds = & (Join-Path $sdk "emulator\emulator.exe") -list-avds 2>$null
    if ($avds) {
        $first = ($avds | Select-Object -First 1).ToString().Trim()
        Write-Host "No device online. Starting emulator: $first" -ForegroundColor Yellow
        Start-Process -FilePath (Join-Path $sdk "emulator\emulator.exe") -ArgumentList "-avd", $first -WindowStyle Normal
        Write-Host "Waiting for emulator to boot..."
        & $adb wait-for-device
        Start-Sleep -Seconds 10
        foreach ($line in (& $adb devices 2>&1)) {
            if ($line -match '^(?<id>\S+)\s+device\s*$') { $online += $Matches['id'] }
        }
    }
}

if ($online.Count -eq 0) {
    Write-Host "No online Android device. Open Android Studio Device Manager and start an emulator." -ForegroundColor Red
    & $adb devices
    exit 1
}

$target = $online[-1]
$env:ANDROID_SERIAL = $target
Write-Host "Using device: $target" -ForegroundColor Green
& $adb devices

Set-Location $PSScriptRoot\..

$port = Get-FreeExpoPort
if ($port -ne 8034) {
    Write-Host "Port 8034 is busy - using $port (stop npm run web / android:go to free 8034)" -ForegroundColor Yellow
}
else {
    Write-Host "Metro port: $port" -ForegroundColor Green
}

$expoPkg = "host.exp.exponent"
$pkgList = & $adb -s $target shell pm list packages $expoPkg 2>$null
$expoInstalled = $pkgList -match "package:$expoPkg"

if ($expoInstalled) {
    Write-Host "Expo Go already installed - skipping APK install (avoids DUPLICATE_PACKAGE error)" -ForegroundColor Green
    $lanIp = Get-LanIPv4
    $expUrl = "exp://${lanIp}:$port"
    Write-Host "Metro URL: $expUrl"

    $workDir = (Get-Location).Path
    $metroJob = Start-Job -ScriptBlock {
        param($dir, $metroPort)
        Set-Location $dir
        npx expo start --port $metroPort
    } -ArgumentList $workDir, $port

    Write-Host "Starting Metro (wait ~20s)..."
    Start-Sleep -Seconds 20
    & $adb -s $target shell am start -a android.intent.action.VIEW -d $expUrl
    Write-Host "Opened project in Expo Go. Metro logs below (Ctrl+C to stop):" -ForegroundColor Green
    Receive-Job $metroJob -Wait
    exit $LASTEXITCODE
}

npx expo start --android --port $port
