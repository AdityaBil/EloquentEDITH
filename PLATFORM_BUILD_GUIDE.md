# Eloquent Edith — Cross-Platform Build & Install Guide

This guide covers building, running, and packaging the **system-wide Quick Grammar Orb** across **Windows**, **macOS**, **Android**, and **iOS** from a single shared contract (`shared/edith-orb-contract.json`).

---

## 1. Shared Contract & Backend API

- **Contract:** `shared/edith-orb-contract.json` (and `shared/edith-orb-client.mjs`)
- **Production API:** `https://eloquentedith.onrender.com`
- **Production Web Studio:** `https://eloquentedith-1.onrender.com`
- **Local API (optional):**
  ```bash
  uvicorn api:app --host 127.0.0.1 --port 8000
  ```
- **CORS (`FRONTEND_ORIGIN`):** Already includes `capacitor://localhost,https://localhost`. The Electron desktop app calls the API from its Node main process, so it has no browser CORS constraints.

---

## 2. Desktop App — Windows & macOS (`desktop/`)

### Prerequisites
- Node.js 18+ (Node 20 LTS recommended)

### Local Development & Verification
```bash
cd desktop
npm install
npm run check     # Syntax check across main, preload, and renderer scripts
npm test          # Runs shared contract, cold-start retry/LRU, and settings store tests
npm start         # Launches the floating EE Orb + System Tray / Menu Bar app
```

### Packaging for Windows (run on Windows)
```bash
cd desktop
npm ci
npm run build:win
```
Outputs in `desktop/dist-release/`:
- NSIS Installer (`Eloquent Edith Setup 1.1.0.exe`, `x64` + `arm64`)
- Portable executable (`Eloquent Edith 1.1.0.exe`)

### Packaging for macOS (run on macOS)
```bash
cd desktop
npm ci
npm run build:mac
```
Outputs in `desktop/dist-release/`:
- Universal (`arm64` + `x64`) `.dmg` and `.zip`
- Includes `NSAccessibilityUsageDescription` and `NSAppleEventsUsageDescription` in `Info.plist`.
- **First-run macOS permission:** Open **System Settings → Privacy & Security → Accessibility** and enable **Eloquent Edith** for global Select & Fix (`Cmd+Shift+E`). If declined, clipboard fallback still works.

---

## 3. Android Native System-Wide Orb (`frontend/android/`)

### Prerequisites
- JDK 21, Android SDK Platform 36, Build-Tools `35.0.0` / `36.0.0`, `ANDROID_HOME` configured

### Build & Install
```bash
cd frontend
npm ci
npm run build
npx cap sync android

cd android
./gradlew assembleDebug
adb install -r app/build/outputs/apk/debug/app-debug.apk
```
To override the API URL at build time:
```bash
./gradlew assembleRelease -PEDITH_API_BASE_URL=https://eloquentedith.onrender.com
```
See `MOBILE.md` Section 4 for Play Store signing (`bundleRelease`), `SYSTEM_ALERT_WINDOW` / `EdithAccessibilityService` / `ACTION_PROCESS_TEXT` details, and the ADB test checklist.

---

## 4. iOS Companion — Custom Keyboard & Share Extension (`frontend/ios/`)

Requires **macOS + Xcode 16+** and `xcodegen` (`brew install xcodegen`).

### Generate Project & Build
```bash
cd frontend
npm ci
npm run build
npx cap sync ios

cd ios/App
xcodegen generate
open App.xcodeproj
```

### Signing & Capabilities Checklist in Xcode
1. Select your Apple Developer Team on all 3 targets:
   - `App` (`com.adityab.eloquentedith`)
   - `EdithKeyboard` (`com.adityab.eloquentedith.keyboard`)
   - `EdithShareExtension` (`com.adityab.eloquentedith.share`)
2. Confirm the **App Groups** capability (`group.com.adityab.eloquentedith`) is enabled on all 3 targets (already referenced in `.entitlements`).
3. Confirm `RequestsOpenAccess = true` in `EdithKeyboard/Info.plist`.
4. **Product → Archive → Distribute App** (TestFlight / App Store).
5. On iPhone: **Settings → General → Keyboard → Keyboards → Add New Keyboard → Eloquent Edith**, then enable **Allow Full Access**.
