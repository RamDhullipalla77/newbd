# Verifies Android SDK / adb for `npm run android`.
# Run after installing Android Studio: SDK Manager → Android SDK + Platform-Tools.

$sdk = $env:ANDROID_HOME
if (-not $sdk) {
    $default = Join-Path $env:LOCALAPPDATA "Android\Sdk"
    if (Test-Path $default) { $sdk = $default }
}

if (-not $sdk -or -not (Test-Path $sdk)) {
    Write-Host ""
    Write-Host "Android SDK not found." -ForegroundColor Red
    Write-Host "1. Install Android Studio: https://developer.android.com/studio"
    Write-Host "2. Open Android Studio → More Actions → SDK Manager"
    Write-Host "3. Install: Android SDK Platform-Tools, Android SDK Build-Tools, one system image"
    Write-Host "4. Device Manager → Create Virtual Device → start the emulator"
    Write-Host "5. Re-run this script, then: npm run android"
    Write-Host ""
    Write-Host "Or use a physical phone (no SDK): npm run android:go + Expo Go app"
    exit 1
}

$adb = Join-Path $sdk "platform-tools\adb.exe"
if (-not (Test-Path $adb)) {
    Write-Host "SDK found at $sdk but adb missing. Install 'Android SDK Platform-Tools' in SDK Manager." -ForegroundColor Red
    exit 1
}

Write-Host "ANDROID_HOME=$sdk" -ForegroundColor Green
Write-Host "adb OK: $adb" -ForegroundColor Green
& $adb devices

$offline = & $adb devices 2>&1 | Select-String "offline"
if ($offline) {
    Write-Host ""
    Write-Host "WARNING: offline emulator(s) detected. Expo may fail." -ForegroundColor Yellow
    Write-Host "Fix: close extra emulators in Device Manager, or run:"
    Write-Host "  adb -s emulator-5554 emu kill"
    Write-Host "Then: npm run android"
}

Write-Host ""
Write-Host "For this PowerShell session, run:" -ForegroundColor Cyan
Write-Host "`$env:ANDROID_HOME = '$sdk'"
Write-Host "`$env:Path = '$sdk\platform-tools;' + `$env:Path"
