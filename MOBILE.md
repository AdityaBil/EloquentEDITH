# Eloquent Edith — Native Android & iOS Guide

Native shells wrap the **same** `frontend/dist` React bundle via Capacitor 8.
No React UI is duplicated. Provider keys stay on the FastAPI server.

- App ID: `com.adityab.eloquentedith`
- App name: `Eloquent Edith`
- Android scheme: `https://localhost` · iOS scheme: `capacitor://localhost`
- Native API base URL: `https://eloquentedith-api.onrender.com` (override per build, see below)

---

## 1. Speed rules (already wired)

| Moment | What fires |
| --- | --- |
| Web boot | `GET /health?warm=1` with `priority: "high"` before React mounts |
| Native launch / resume | `warmup.js` `warmEngineNow()` + native `EdithAPIClient.warmup()` / `SceneDelegate.sceneDidBecomeActive` |
| Android Orb opens | `EdithPopoverView` init calls `warmup()` |
| Android Live Assist pause | `EdithOrbService.handleLiveCheck` reuses the warm OkHttp pool |
| iOS keyboard appears | `KeyboardViewController.viewDidAppear` → `warmup()` |
| iOS share sheet opens | `ShareViewController.viewDidAppear` → `warmup()` |

- Stale requests are cancelled immediately: `AbortController` (web), `OkHttp Call.cancel()` (Android), `URLSessionDataTask.cancel()` via Swift `Task` cancellation (iOS).
- The website downloads **0 bytes** of native code or APK. `nativeBridge.js`, `EdithOrb.jsx`, and `MobileOrbSettings.jsx` are `React.lazy()` chunks imported only on native or after an explicit Orb toggle.
- `EdithOrb.jsx` loads only when the user enables it (web: inside the Install sheet; iOS: Orb settings, on by default once enabled; Android: native overlay instead).

---

## 2. Web + PWA verification

```bash
cd frontend
npm run build
```

Checks:
- `dist/index.html` has no `<link rel="prefetch">` and no APK URL.
- `dist/assets/nativeBridge-*.js`, `EdithOrb-*.js`, `MobileOrbSettings-*.js` exist as lazy chunks and are **not** in the initial `index-*.js`.
- Initial JS stays under **110 kB gzip**.
- `dist/manifest.webmanifest` (4 shortcuts), `dist/sw.js` (zero precache until `CACHE_APP_SHELL`), and `dist/icons/*` are intact.
- No `localStorage`, `sessionStorage`, or `indexedDB` calls exist in `frontend/src`.

---

## 3. Capacitor sync

```bash
cd frontend
npm run build
npx cap sync            # copies dist/ into android/ and ios/, updates plugins
```

Override the public API URL at build time (never put an LLM key here):

- Android: `./gradlew assembleRelease -PEDITH_API_BASE_URL=https://your-api.example.com`
  or set `EDITH_API_BASE_URL` in the environment / `~/.gradle/gradle.properties`.
- iOS: change `EDITH_API_BASE_URL` in `frontend/ios/App/project.yml` before `xcodegen generate`.

Backend CORS must include both native origins (already in `render.yaml` and `.env.example`):

```env
FRONTEND_ORIGIN=https://eloquentedith-web.onrender.com,capacitor://localhost,https://localhost
```

Do **not** set `FRONTEND_ORIGIN=*`.

---

## 4. Android (Kotlin, API 26+, target API 36)

### 4.1 Requirements
- JDK 21 (Capacitor 8 / AGP 8.13; `compileOptions` and `kotlinOptions.jvmTarget` are set to `21`)
- Android SDK Platform 36 + Build-Tools (`35.0.0` / `36.0.0`) + `platform-tools`
- Android Studio (Ladybug or newer) or `ANDROID_HOME` set (if installing CLI-only without Android Studio, use `cmdline-tools;19.0` for Java `sdkmanager`)

### 4.2 Build debug and release

```bash
cd frontend/android
./gradlew assembleDebug
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

Release (AAB for Play, APK for GitHub Releases):

```bash
# 1) Create a keystore OUTSIDE the repo (NEVER commit .jks / key.properties):
keytool -genkeypair -v -keystore ~/edith-release.jks -alias edith \
  -keyalg RSA -keysize 2048 -validity 10000

# 2) Create android/key.properties (gitignored):
#    storeFile=/absolute/path/to/edith-release.jks
#    storePassword=...
#    keyAlias=edith
#    keyPassword=...

cd frontend/android
./gradlew bundleRelease      # app/build/outputs/bundle/release/app-release.aab
./gradlew assembleRelease    # app/build/outputs/apk/release/app-release.apk
```

Add this signing block to `android/app/build.gradle` when you have the keystore (it is
deliberately **not** committed with credentials):

```groovy
def keystoreProperties = new Properties()
def keystorePropertiesFile = rootProject.file("key.properties")
if (keystorePropertiesFile.exists()) {
    keystoreProperties.load(new FileInputStream(keystorePropertiesFile))
}
android {
    signingConfigs {
        release {
            if (keystorePropertiesFile.exists()) {
                storeFile file(keystoreProperties['storeFile'])
                storePassword keystoreProperties['storePassword']
                keyAlias keystoreProperties['keyAlias']
                keyPassword keystoreProperties['keyPassword']
            }
        }
    }
    buildTypes {
        release {
            signingConfig keystorePropertiesFile.exists() ? signingConfigs.release : signingConfigs.debug
        }
    }
}
```

### 4.3 Publish the APK and wire `VITE_ANDROID_APK_URL`

1. Create a GitHub Release (for example `v1.0.0`).
2. Upload the signed `eloquent-edith.apk` as a release asset (do not upload `.jks`).
3. On Render (static site env) set:
   `VITE_ANDROID_APK_URL=https://github.com/<user>/<repo>/releases/latest/download/eloquent-edith.apk`
4. Redeploy the static site. The link appears **only** inside the Install app modal on Android after the user opens it. Nothing is prefetched.

### 4.4 What is in the Android shell

| File | Role |
| --- | --- |
| `orb/EdithOrbService.kt` | Foreground service (`specialUse`), quiet notification with **Pause** / **Hide** actions, overlay Orb, spring edge-snap, velocity tilt, 20 s idle edge-tab, excluded-app and IME inset avoidance, drag-to-bottom `× Hide Orb`, clean teardown in `onDestroy()` |
| `orb/EdithPopoverView.kt` | Expanded refinement sheet: mode pills, register/level cycler, inline diff cards (coral spelling, gold grammar/punctuation, lime phrasing/clarity), Apply / Ignore, Accept all, **Fix & Replace** or **Fix & Copy**, offline CEFR tab, explicit **Check clipboard**, 600 ms debounce, LRU cache (max 20), 429 countdown |
| `orb/EdithApiClient.kt` | OkHttp keep-alive warmup, `Call.cancel()`, ephemeral in-memory LRU, `Retry-After` parsing, no logging |
| `orb/EdithAccessibilityService.kt` | Optional Live Assist. OFF by default. Hard skips: `isPassword`, PASSWORD / VISIBLE_PASSWORD / WEB_PASSWORD / NUMBER_PASSWORD / PHONE variations, OTP + card keywords and autofill-style tokens in `hintText` / `contentDescription` / `tooltipText` / `viewIdResourceName`, authenticator/password-manager/system packages, user-excluded packages. Replaces via `ACTION_SET_TEXT` + `ACTION_SET_SELECTION` |
| `orb/EdithProcessTextActivity.kt` | `ACTION_PROCESS_TEXT` → **Refine with Eloquent Edith**, returns corrected text to the host app |
| `orb/EdithShareActivity.kt` | `ACTION_SEND` `text/plain` → opens app with ephemeral in-memory text |
| `orb/EdithTileService.kt` | Quick Settings tile to toggle the Orb |
| `orb/EdithOrbPlugin.kt` | Capacitor bridge: permission status, config, start/stop, one-shot `getPendingSharedText` |
| `orb/OrbView.kt` | Drawn Obsidian/gold/lime Orb with state rings and `1` / `2` / `3+` badge |
| `orb/OrbConfig.kt` | Non-sensitive settings only (`edith_orb_settings` SharedPreferences) |
| `orb/PendingShareStore.kt` | Volatile in-memory handoff; `take()` clears immediately |
| `assets/cefr_lexicon.json` | Generated from `frontend/src/data/cefrLexicon.js` (16 ladders, 96 words) |

Manifest highlights: `allowBackup="false"`, `usesCleartextTraffic="false"`, data-extraction rules
exclude all preferences/databases/files from cloud backup and device transfer.

### 4.5 ADB test checklist

```bash
# Install and launch
adb install -r app/build/outputs/apk/debug/app-debug.apk
adb shell am start -n com.adityab.eloquentedith/.MainActivity

# Grant overlay permission (or use the in-app Grant button)
adb shell appops set com.adityab.eloquentedith SYSTEM_ALERT_WINDOW allow

# Open the in-app Orb settings
# (top bar "Orb" chip → turn on "Floating Orb over other apps")

# Check service + notification
adb shell dumpsys activity services com.adityab.eloquentedith | grep -i EdithOrbService
adb shell dumpsys notification --noredact | grep -i "Eloquent Edith Orb"

# Quick Settings tile
adb shell cmd statusbar add-tile com.adityab.eloquentedith/.orb.EdithTileService

# Default safe mode: select text in any app -> "Refine with Eloquent Edith"
# Share sheet: select text -> Share -> Eloquent Edith (app opens with text prefilled)
adb shell am start -a android.intent.action.SEND -t text/plain \
  --es android.intent.extra.TEXT "i didnt recieve the file yet" \
  -n com.adityab.eloquentedith/.orb.EdithShareActivity

# Verify ephemeral share read cleared
adb shell am start -a android.intent.action.SEND -t text/plain \
  --es android.intent.extra.TEXT "check this sentence" \
  -n com.adityab.eloquentedith/.orb.EdithShareActivity
# (in the app: text appears once; re-opening the app does not show it again)

# Screen-off wipe: lock the device while the sheet is open
adb shell input keyevent KEYCODE_SLEEP
```

Manual checks on a device or emulator:
1. Orb drag, release → magnetic snap left/right with spring; light haptic tick.
2. Drag to the bottom center → `× Hide Orb` pill appears → release hides the Orb.
3. Open WhatsApp/Gmail/Slack, tap a text field so the keyboard opens → the Orb stays above the keyboard and does **not** cover the Send button.
4. Tap the Orb in a host app: sheet appears above the keyboard. With Live Assist OFF, paste/type into the input and tap **Check** (manual mode).
5. Tap **Check clipboard** once: it reads the clipboard only on that tap.
6. Turn on the accessibility service only after reading the prominent disclosure. Try a password field, OTP field, card field, and a bank app: the Orb must collapse to a slim edge tab and never propose a fix. Verify with `adb logcat` that no draft text is logged.
7. `adb shell am force-stop com.adityab.eloquentedith` then relaunch: no draft text exists in SharedPreferences, files, or databases:
   `adb shell run-as com.adityab.eloquentedith ls -R /data/data/com.adityab.eloquentedith` (expect only `shared_prefs/edith_orb_settings.xml` with size/edge/opacity/toggles).

### 4.6 Play Store compliance notes

- **Prominent Disclosure (Accessibility / special use):** the in-app **Set up Live Assist** screen shows the plain-English disclosure *before* opening Accessibility Settings. It explains what is read, why, what is excluded, and that nothing is stored.
- **Data Safety form:** No data collected, no data shared. Draft text is processed ephemerally in memory for the API request and is not stored by the app. Settings are stored on-device only and are not collected.
- **Foreground service:** declare `specialUse` with the subtype property (already in the manifest). The notification shows **no draft text**. Provide the Play Console video showing the Orb use case.
- **Permissions:** `SYSTEM_ALERT_WINDOW` (Orb), `FOREGROUND_SERVICE` + `FOREGROUND_SERVICE_SPECIAL_USE` (Orb), `POST_NOTIFICATIONS` (service notification), `VIBRATE` (haptics), `INTERNET`. No `QUERY_ALL_PACKAGES`.
- **Accessibility declaration:** Live Assist is optional and not required for any core feature (selection action, Share, clipboard button, and manual input all work without it).
- **Target API:** 36 (Play requirement); min API 26.

---

## 5. iOS (Swift, iOS 16+, requires macOS + Xcode)

Apple does **not** allow third-party floating overlays over, or text access inside, other apps.
The iOS build uses the approved Grammarly-on-iOS architecture:

| Target / folder | Role |
| --- | --- |
| `App/` | Capacitor app shell, in-app Orb, `EdithOrbPlugin`, App Intents |
| `App/EdithCore/` | Shared Swift: theme, config, ephemeral App Group buffer, `URLSession` API client, CEFR loader, drawn `EdithOrbButton`. Never imports app-only APIs; safe for extensions |
| `EdithKeyboard/` | `UIInputViewController` keyboard: dark `#101316` / `#15191c` keys, glowing Orb button, 600 ms Live check (OFF by default), inline `deleteBackward()` + `insertText()`, globe key `advanceToNextInputMode()`, Full Access disclosure |
| `EdithShareExtension/` | Share sheet modal: Grammar / Enhance / Synonyms / Polish, Copy, Open in App via ephemeral App Group buffer |
| `App/EdithIntents.swift` | “Enhance Text with Eloquent Edith” and “Check Grammar with Eloquent Edith” for Siri, Action Button, Back Tap |

### 5.1 Setup on macOS

```bash
cd frontend
npm ci
npm run build
npx cap sync ios

brew install xcodegen          # once
cd ios/App
xcodegen generate              # builds App.xcodeproj with all 3 targets
open App.xcodeproj
```

> Always run `xcodegen generate` after pulling changes. The plain Capacitor template
> `App.xcodeproj` does not include the keyboard/share targets; the XcodeGen spec in
> `ios/App/project.yml` is the source of truth.

### 5.2 Signing, App Groups, capabilities

1. Select the **App** target → Signing & Capabilities → choose your Team. Xcode creates the
   App ID `com.adityab.eloquentedith`.
2. Add the **App Groups** capability with `group.com.adityab.eloquentedith` to **all three**
   targets (App, EdithKeyboard, EdithShareExtension). Entitlements files already reference it.
3. Create matching App IDs for `com.adityab.eloquentedith.keyboard` and
   `com.adityab.eloquentedith.share` (or let Xcode manage signing automatically).
4. **EdithKeyboard** → `Info.plist` already sets `RequestsOpenAccess = true`. App Review
   requires a clear reason; the keyboard shows this disclosure in-app and in the keyboard panel:
   *“Allow Full Access is used solely for HTTPS API calls to Eloquent Edith. No text is logged
   or stored. iOS disables custom keyboards in password and OTP fields.”*
5. Set `EDITH_API_BASE_URL` in `project.yml` (project-level setting) to your HTTPS FastAPI URL.
6. Bump `MARKETING_VERSION` / `CURRENT_PROJECT_VERSION` for TestFlight.
7. Product → Archive → Distribute App → TestFlight / App Store.

### 5.3 App Store Privacy Nutrition Label

Choose **Data Not Collected**:
- Draft text is sent over HTTPS to the Eloquent Edith API and processed ephemerally in memory
  (120 s server LRU, no request logging, no disk storage). It is not linked to the user and is
  not used for tracking.
- No analytics SDKs, no advertising identifiers, no clipboard polling, no contact/photo access.
- Settings (keyboard Live check toggle, app Orb toggle) stay on the device.

App Privacy answers: **Data Not Collected**. Tracking: **No**.

### 5.4 Physical iPhone checklist (cannot be verified on Windows)

- [ ] Install via TestFlight, add keyboard in Settings → General → Keyboard → Keyboards → Add New Keyboard → Eloquent Edith, enable **Allow Full Access**.
- [ ] Open Notes/Messages/Safari: keyboard appears with dark keys and glowing Orb; without Full Access, only the disclosure shows and typing still works.
- [ ] Tap the Orb in a text field: Grammar fixes appear; **Apply fix** replaces only the checked suffix (`deleteBackward` + `insertText`), cursor lands at the end, text after the cursor is unchanged.
- [ ] Toggle **Live ON**, type a sentence with a typo, pause 600 ms: Orb shows oxblood pulse while checking, then gold badge with issue count; **Live OFF** stops all reads.
- [ ] Globe key switches keyboards cleanly; return/space/delete/123/shift all work in Messages, WhatsApp, Gmail, and Safari.
- [ ] Password and OTP fields (e.g., a website login): iOS swaps to the system keyboard, never Eloquent Edith.
- [ ] Share a sentence from Safari/Notes → Share → Eloquent Edith → pick a mode → **Copy** or **Open in App**. After Open in App, the text arrives once in Enhance; force-quit and relaunch the app → text is gone (App Group buffer wiped on read).
- [ ] Lock the screen with the app open, unlock, force-quit app: no draft remains.
- [ ] Shortcuts app / Action Button / Back Tap: “Enhance Text with Eloquent Edith” and “Check Grammar with Eloquent Edith” return a dialog with the refined text.

If the extension does not appear in the Share sheet on first install, open the app once, then
re-check the Share sheet (iOS registers extensions after first launch).

---

## 6. Privacy and permission audit

| Data | Web/PWA | Android | iOS |
| --- | --- | --- | --- |
| Draft text on disk | Never | Never (in-memory view fields + volatile share store) | Never (in-memory + ephemeral App Group buffer, wiped on read + 120 s expiry) |
| `localStorage` / `sessionStorage` / `IndexedDB` | Not used | Not used | Not used |
| SQLite / files / logs / analytics | None | None (`allowBackup=false`, no logging code) | None |
| Clipboard | Read only on explicit paste/copy action | Read only on explicit **Check clipboard** tap; write only on Copy/Fix & Copy | Read/write only on explicit Copy/Apply; no polling |
| Stored settings | Memory only on web | `edith_orb_settings` prefs: enabled, size, opacity, edge, live assist, excluded packages | `UserDefaults`: Orb config JSON + keyboard Live toggle |
| API keys | Server only | Server only | Server only |
| Backup / transfer | n/a | Excluded via `edith_data_extraction_rules.xml` | App Group buffer removed on background; no Keychain use |

Server (`api.py`): no `print`/logging of request or response text; 422 validation, 429 with
`Retry-After`, 502 on upstream failure; CORS is an explicit allow-list.

---

## 7. What could not be verified in this environment

- **Android emulator / device runtime tests:** no device or AVD is attached on this Windows machine (`adb devices` and `avdmanager list avd` are empty). `assembleDebug`, `lintDebug`, and `apkanalyzer manifest print` all passed.
- **iOS build / TestFlight / device tests:** requires macOS with Xcode and a physical iPhone. Static Swift/XcodeGen review fixes were applied, but Xcode compilation was not run.
- **Real LLM calls from the native popover/keyboard:** tested only against `LLM_PROVIDER=demo` locally; real provider calls require a deployed backend or configured `LLM_API_KEY`.
