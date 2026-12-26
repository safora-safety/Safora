# SAFORA — Mobile Safety Application

The **SAFORA Mobile Application** is a personal safety and navigation platform designed for university students, women, and citizens navigating urban corridors and campus perimeters.

It combines crowdsourced hazard telemetry, background walking escorts, automated corridor compliance monitoring, emergency SOS broadcasting with progressive dual-pipe audio evidence capture, and discreet decoy tools.

---

## Key Features

1. **Geospatial Safety Radar & Map**:
   - Hardware-accelerated Leaflet map canvas rendering real-time safety heatmaps via PostGIS DBSCAN clustering.
   - Dynamic safety score badge (0–100) calibrated with per-category exponential recency decay (`6 h`–`336 h` half-lives, static for landslide/damaged_bridge/isolated_area/poor_coverage, `168 h` default, `0.25` floor), BIS seismic zone weighting, cached waterlogging multiplier, and community confirmation weighting.

2. **Safe Walk Escort**:
   - Background pedestrian monitoring powered by a native Android Kotlin Foreground Service (`SafeWalkService.kt`).
   - 150-meter corridor compliance tracking with real-time ETA and road distance updates displayed in persistent lock-screen system notifications.
   - 60-second departure grace period and 3-minute post-confirmation snooze to eliminate false deviation alerts.

3. **Guardian SOS & Dual-Pipe Audio Capture**:
   - Instant one-tap emergency broadcast streaming GPS coordinates, battery status, and telemetry to trusted guardians and dispatchers.
   - **Pipe 1**: Emits 5-second 16kHz PCM audio slices live over WebSockets for immediate guardian listening.
   - **Pipe 2**: Continuously records an unbroken 30-second local master file for Cloudinary cloud preservation.
   - **Server Watchdog Rescue**: 8-second server-side watchdog auto-assembles received slices into playable WAV evidence if the device is lost or destroyed mid-broadcast.

4. **Covert Decoy Tools**:
   - **Calculator Decoy**: Fully operational 4-function arithmetic calculator that silently triggers an emergency SOS and haptic feedback upon entering the user's configured per-user duress PIN (4–6 digits, stored in Android Keystore via `react-native-keychain`, no hardcoded default).
   - **Fake Call Simulator**: Configurable bilingual (English/Hindi) incoming call simulator for discreet extraction from uncomfortable situations.
   - **No-Unlock Triggers & Chatted Duress**: Persistent notification action, Quick Settings tile, widget, optional shake, opt-in volume pattern (`apk` flavor), and client-side chat duress codeword (`CHT-4`).

---

## Technical Architecture

| Component | Technology | Rationale |
|---|---|---|
| **Core Framework** | React Native `0.87.1` | Native performance with **Fabric (New Architecture)** and **Hermes** engine. |
| **Language** | TypeScript 5.x | Strict type safety aligned across `@safora/shared-types`. |
| **Native Android Bridge** | Kotlin Foreground Service | Survives Android Doze mode and lock-screen deep sleep for continuous GPS and microphone capture. |
| **Map Rendering** | OpenFreeMap / MapLibre GL in Leaflet WebView | Vector basemap, English-first labels, smooth layer switching, and Esri satellite online-only. |
| **Secure Storage** | `react-native-keychain` | Android Keystore storage for rotating refresh tokens and the per-user duress PIN. |
| **Real-Time Transport** | Socket.IO Client | Persistent listener registry surviving network drops and socket reconnects. |
| **State & Cache** | React Hooks + AsyncStorage | Local hazard queue that auto-synchronizes when network connectivity returns. |

---

## Development Setup

### Prerequisites
- **Node.js**: `v20.x` or `v22.x`
- **Android SDK**: `compileSdk 37` / `targetSdk 36`, NDK `27.1.12297006`
- **JDK**: OpenJDK 17
- Physical Android device (recommended) or Android Virtual Device (AVD)

### 1. Start Metro Bundler
From the monorepo root:
```bash
npm start --workspace=mobile -- --reset-cache
```

### 2. Launch Android Debug Build
In a separate terminal:
```bash
npm run android --workspace=mobile
```

### 3. Configure Environment
Copy `apps/mobile/.env.example` to `apps/mobile/.env` and set `API_BASE_URL` (use `http://10.0.2.2:5000/api` for emulator or your machine's LAN URL for a physical device). Geocoding, routing, and weather are proxied server-side by the backend.

### 4. Run Automated Tests
```bash
npm test --workspace=mobile
```
Executes the mobile Jest test suites (component tests, safety overlays, decoy modals, services, and V2 workflows).

---

## Production Release Build

To compile a signed standalone release APK (or Play Store bundle), configure `SAFORA_UPLOAD_STORE_FILE`, `SAFORA_UPLOAD_STORE_PASSWORD`, `SAFORA_UPLOAD_KEY_ALIAS`, and `SAFORA_UPLOAD_KEY_PASSWORD` (or `MYAPP_UPLOAD_*` equivalents; pass `-PALLOW_DEBUG_SIGNING=true` only for local testing):
```powershell
cd android
.\gradlew.bat clean
.\gradlew.bat assembleApkRelease   # full standalone APK (SMS + volume trigger, version 2.0.0)
# or: .\gradlew.bat bundlePlayRelease  # Play Store safe AAB (no SEND_SMS or AccessibilityService)
```
The release outputs are generated at:
```text
android/app/build/outputs/apk/apk/release/app-apk-release.apk
android/app/build/outputs/bundle/playRelease/app-play-release.aab
```
