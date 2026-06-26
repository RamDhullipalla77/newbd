# Fixes INSTALL_FAILED_DUPLICATE_PACKAGE for Expo Go (host.exp.exponent).

$sdk = $env:ANDROID_HOME
if (-not $sdk) { $sdk = Join-Path $env:LOCALAPPDATA "Android\Sdk" }
$env:Path = "$sdk\platform-tools;$env:Path"
$adb = Join-Path $sdk "platform-tools\adb.exe"

$target = $env:ANDROID_SERIAL
if (-not $target) {
    foreach ($line in (& $adb devices 2>&1)) {
        if ($line -match '^(?<id>\S+)\s+device\s*$') { $target = $Matches['id']; break }
    }
}
if (-not $target) {
    Write-Host "No online device. Start an emulator first." -ForegroundColor Red
    exit 1
}

Write-Host "Device: $target" -ForegroundColor Green
& $adb -s $target shell am force-stop host.exp.exponent 2>$null | Out-Null
& $adb -s $target uninstall host.exp.exponent 2>$null | Out-Null
Write-Host "Expo Go removed (or was not installed)." -ForegroundColor Green
Write-Host "Run: npm run android"
