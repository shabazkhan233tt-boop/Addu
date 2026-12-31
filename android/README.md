# YONO PANEL — Production-Oriented Android Kotlin Project

Native Kotlin Android application combining:
- **System-Wide Draggable Floating Overlay** (`FloatingOverlayService.kt`, `SYSTEM_ALERT_WINDOW`, Android 14+ `specialUse` foreground service)
- **Real MediaProjection Screen Capture** (`ScreenCaptureOcrService.kt`, explicit user consent, `VirtualDisplay` + `ImageReader`, Android 14+ `mediaProjection` foreground service + `MediaProjection.Callback`)
- **On-Device ML Kit OCR** (`MultiplierOcrEngine.kt`, bundled `com.google.mlkit:text-recognition:16.0.1`, zero API keys, strict `x`-suffix parsing, explicit extraction errors—never fabricates fake numbers)
- **Persistent Local Repository** (`ObservedHistoryRepository.kt`, stores verified OCR results & computes real average, highest, lowest, and median)

## Important Disclaimer
- This app **only reads visible multipliers** from user-consented screen captures or gallery screenshots.
- It **never** fabricates random numbers as actual game results and **never** claims to predict future crash multipliers.
- HTML/WebView alone cannot render system-wide overlays or capture other apps' screens; those features run natively in Kotlin.

## Build Instructions

### Option 1: GitHub Actions Cloud Signed Release APK (No local Android Studio required)
1. Unzip this project and push it to a GitHub repository.
2. (Recommended for permanent update signing) Add secrets:
   - `ANDROID_KEYSTORE_BASE64`
   - `ANDROID_KEYSTORE_PASSWORD`
   - `ANDROID_KEY_ALIAS`
   - `ANDROID_KEY_PASSWORD`
3. Open **Actions** -> **Build Signed Release APK** -> Run workflow.
4. Download artifact **AVIATOR-AI-LAB-signed-release-apk** and install on Android.

### Option 2: Local Android Studio / CLI Build
1. Install JDK 17 and Android SDK (API 34).
2. Generate a keystore and build:
   ```bash
   chmod +x scripts/generate-keystore.sh scripts/build-release-apk.sh
   ./scripts/generate-keystore.sh
   ./scripts/build-release-apk.sh
   ```
3. Output signed APK: `app/build/outputs/apk/release/app-release.apk`.

## Android Runtime Permissions
- **Display over other apps** (`SYSTEM_ALERT_WINDOW`) — prompted explicitly when launching the floating overlay.
- **Screen capture** (`MediaProjection`) — Android shows the system consent prompt before every capture frame.
- **Notifications** (`POST_NOTIFICATIONS`, Android 13+) — displays active foreground service status and Close action.
- **No `INTERNET` permission** — all OCR and local statistics stay strictly on-device.
