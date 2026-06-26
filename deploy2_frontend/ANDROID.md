# Run on Android

## Error you saw

```
Failed to resolve the Android SDK path
'adb' is not recognized
```

**Cause:** Android Studio / SDK is not installed (or `adb` is not on `PATH`).

---

## Option 1 — Physical phone (fastest, no SDK)

1. Install **Expo Go** from Google Play.
2. Start backend: `py -3.12 run.py` in `backend/` (port **8035**).
3. Edit `frontend/.env` — use your PC Wi‑Fi IP, **not** `127.0.0.1`:

   ```
   EXPO_PUBLIC_API_BASE_URL=http://192.168.10.237:8035
   ```

   Find IP: `ipconfig` → IPv4 Address. Phone and PC must be on the same Wi‑Fi.

4. Stop any `npm run web` on port 8034, then:

   ```powershell
   cd frontend
   npm run android:go
   ```

5. Scan the QR code with Expo Go.

---

## Option 2 — Android emulator (`npm run android`)

### Install (one time)

1. Download [Android Studio](https://developer.android.com/studio).
2. **SDK Manager** → install:
   - Android SDK Platform-Tools
   - Android SDK Build-Tools
   - At least one **Android** platform (e.g. API 34)
3. **Device Manager** → **Create device** → start the emulator.

### Set environment (recommended — permanent)

Windows **Settings → System → About → Advanced system settings → Environment variables**:

| Variable | Value |
|----------|--------|
| `ANDROID_HOME` | `C:\Users\TulasiramDhullipalla\AppData\Local\Android\Sdk` |
| **Path** (add) | `%ANDROID_HOME%\platform-tools` |
| **Path** (add) | `%ANDROID_HOME%\emulator` |

Restart PowerShell / Cursor after saving.

`npm run android` also sets these automatically via `scripts/run-android.ps1`.

### Verify

```powershell
cd frontend
npm run android:check
adb devices
```

You should see **one** line ending in `device` (not `offline`).

**`device offline` error:** You have two emulators; Expo picked the dead one. Fix:

```powershell
adb -s emulator-5554 emu kill
adb devices
```

Only keep the running emulator (e.g. `emulator-5556   device`), then `npm run android` again.

### Create & start an emulator (if none exists)

Android Studio → **Device Manager** (phone icon) → **Create device** → pick a phone → download a system image → **Finish** → click **Play** to start.

Or list AVDs in terminal:
```powershell
& "$env:LOCALAPPDATA\Android\Sdk\emulator\emulator.exe" -list-avds
```

### Run

**Terminal 1 — backend:**

```powershell
cd backend
py -3.12 run.py
```

**Terminal 2 — app:**

```powershell
# If your prompt is already ...\Proof_of_concept\frontend>, do NOT run "cd frontend" again.
cd "c:\Users\TulasiramDhullipalla\Downloads\proof_of_concept_live\web_mobile_tab\Proof_of_concept\frontend"
npm run android
```

Stop `npm run web` / `npm run android:go` first if you want port **8034**; otherwise the script auto-picks **8037** or **8081**.

The script sets `ANDROID_HOME`, starts an AVD if none is running, then launches Expo on the emulator.

### `INSTALL_FAILED_DUPLICATE_PACKAGE` (Expo Go)

Expo Go (`host.exp.exponent`) is already on the emulator or a stuck install is pending.

**Quick fix:**

```powershell
npm run android:fix-expo
npm run android
```

**Or** open **Expo Go** on the emulator manually and enter the URL shown in the terminal (e.g. `exp://192.168.10.237:8082`).

Updated `run-android.ps1` skips reinstall when Expo Go is already installed.

Emulator API URL is automatic: `http://10.0.2.2:8035` (no `.env` change).

---

## Port 8034 already in use

Stop the web dev server (`Ctrl+C` on `npm run web`), or use:

```powershell
npm run android:go   # Metro on 8081, Expo Go only
```
