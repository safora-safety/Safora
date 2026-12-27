# Safora – Community Safety and Safe Walk App

[![React Native](https://img.shields.io/badge/React%20Native-0.87.1%20(Fabric)-61DAFB?logo=react&logoColor=black)](https://reactnative.dev)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.x-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Node.js](https://img.shields.io/badge/Node.js-22%2B-339933?logo=node.js&logoColor=white)](https://nodejs.org)
[![Express](https://img.shields.io/badge/Express-5.x-000000?logo=express&logoColor=white)](https://expressjs.com)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-15%2B-4169E1?logo=postgresql&logoColor=white)](https://www.postgresql.org)
[![PostGIS](https://img.shields.io/badge/PostGIS-Spatial%20Engine-336791)](https://postgis.net)
[![Tests](https://img.shields.io/badge/tests-300%20automated%20%2B%20143%20field-brightgreen)](docs/v2/testing-and-beta.md)
[![Version](https://img.shields.io/badge/version-2.0.0%20(V2%20complete)-blue)](docs/changelog.md)

| | |
|---|---|
| **Academic context** | Minor Project-I, submitted in partial fulfilment of the requirements for the degree of Bachelor of Technology in Computer Science & Engineering |
| **Institution** | Dev Bhoomi Uttarakhand University (DBUU), Dehradun |
| **Batch** | 2026 – 2027 |
| **Supervisor** | Mr. Mukesh Rajput, Assistant Professor, Department of CSE, SoEC, DBUU |
| **Team** | Arushi Saxena (24BTCSE0241), Anurag Suyal (24BTCSE0264), Aman Singh Kunwar (24BTCSE0321), Shubham Kumar (24BTCSE0333) |
| **Status** | **V2 complete** (version `2.0.0`, Phases 0–8 implemented; legal/external beta ops tracked in [`docs/v2/security-privacy-compliance.md`](docs/v2/security-privacy-compliance.md)) |
| **Live backend** | https://safora-backend.onrender.com/ |
| **Live admin console** | https://safora-admin.onrender.com/ |

## Summary

Safora is a community-powered personal-safety navigation and emergency-response application for campus and urban settings. Standard navigation applications optimise for distance and speed. Safora helps walkers, especially women and students travelling at night or in unfamiliar areas, to judge risk and to get help.

- Users **report hazards** (11 categories including `lighting`, `road_hazard`, `waterlogging`, `isolated_area`, `traffic`, `harassment`, `landslide`, `wildlife`, `poor_coverage`, `damaged_bridge`, and `other`), and the reports become a live **safety score**, **heat map**, and proximity alerts with unique confirmations and duplicate detection.
- A **Safe Walk** (plus lightweight **Walk with Me**, **Check-In Timer**, **Scheduled Walk** reminders, and **Battery Dead-Man's Switch**) shares the live location with accepted guardians. If the walker leaves the planned corridor, loses contact, goes overdue, or misses a check-in, a **server-side watchdog** escalates through a 3-tier priority ladder, even if the phone has stopped working.
- A **one-tap SOS** (plus notification action, Quick Settings tile, widget, shake, opt-in volume pattern via `VolumePanicAccessibilityService` in the `apk` flavor, and per-user calculator/chat duress triggers with encrypted server backup) sends position and battery level at once, streams 30 seconds of dual-pipe audio, can sound a loud siren, and attaches an optional AES-256-GCM **emergency medical card**. (`SEND_SMS` / `SmsSentReceiver` intentionally removed from the `apk` flavor.)
- **In-app chat** (`CHT-1..4`, 5th bottom tab) supports walk/SOS threads, accepted-contact DMs, voice notes/images, and a client-side duress codeword synced with encrypted server backup.
- **Environmental safety** integrates Open-Meteo weather overlays (with animated `WeatherGreetingCard` on Home), USGS earthquake advisories, NDMA Sachet RSS alerts (`POST /api/internal/sachet-check`), BIS seismic-zone weighting, OSM safe places, and verified safe stops.
- A **web console** lets `'moderator'` and `'admin'` staff moderate reports (with moderator PII masking and `GET /api/abuse-flags/mine`), manage SOS dispatch timelines (with live evidence audio auto-play disabled and `AudioPlayer` fixes), assign responders, create staff users (`POST /api/users`), export non-certified evidence packets (JSON/PDF), and view response-time analytics.

## System Overview

```mermaid
flowchart TD
    User(["Mobile user<br/>student or citizen"])
    Guardian(["Guardian"])
    Admin(["Operations lead<br/>web console"])

    subgraph MobileApp["Mobile app (React Native + Kotlin service)"]
        Radar["Safety radar and map"]
        SafeWalk["Safe Walk engine<br/>configurable corridor, default 150 m"]
        SOS["One-tap SOS, siren,<br/>dual-pipe audio"]
    end

    subgraph WebAdmin["Admin console (React + Vite)"]
        Live["Live operations radar"]
        Queue["SOS dispatch queue<br/>with live audio"]
        Mod["Hazard moderation"]
        Users["User directory"]
    end

    subgraph Backend["Backend (Node.js + Express + Socket.IO)"]
        Auth["JWT auth and role guards"]
        Score["Decay-weighted safety score"]
        WD["Watchdog<br/>30 s tick"]
        Incident["Incident manager<br/>and audio stitcher"]
    end

    subgraph Data["PostgreSQL + PostGIS"]
        DB[("geography(Point, 4326)<br/>GiST index")]
    end

    subgraph External["External services"]
        FCM["Firebase Cloud Messaging"]
        CLD["Cloudinary"]
    end

    User <--> MobileApp
    Guardian <--> MobileApp
    Admin <--> WebAdmin
    MobileApp <==>|"HTTPS and WSS"| Backend
    WebAdmin <==>|"HTTPS and WSS"| Backend
    Backend <--> DB
    Backend --> FCM
    Backend --> CLD
    FCM --> Guardian
```

## Documentation

All specifications, diagrams and guides are in [`docs/`](docs/README.md). Start with the master index.

| Version | Status | Contents |
|---|---|---|
| [**V1**](docs/v1/README.md) | Historical snapshot | Frozen V1 baseline: architecture and data-flow diagrams, V1 API, database, safety algorithms, audio pipeline |
| [**V2**](docs/v2/README.md) | **Complete** (`2.0.0`) | Phases 0–8: Brevo e-mail, rotating sessions, guardian handshake, escalation ladder, routing/search v2, chat, medical card, weather/quakes, moderator queue, admin ops |
| [**V3**](docs/v3/README.md) | Research | AI safe-route recommendation, offline mesh messaging, hazard image detection, voice-activated SOS |
| [Project status](docs/project-status.md) | Live | Scorecard, metrics, deferred external items |
| [Changelog](docs/changelog.md) | Live | Release notes through `2.0.0` |
| [Developer setup](docs/setup.md) | Live | Prerequisites, env vars, migrations, background jobs, signing & builds |

## Modules (Version 2.0.0)

1. **Accounts, e-mail & session hardening.** 15-minute JWT (`JWT_EXPIRES_IN=15m`) + 30-day rotating refresh tokens (`REFRESH_TOKEN_DAYS=30`) in Android Keystore via `react-native-keychain`, `token_version` revocation, Google Sign-In, Brevo transactional e-mail (SMTP primary + HTTPS API backup + bounce webhook; real Safora PNG logo across all 16 templates, `staff-welcome` with redacted vars, and `role-updated` emails), OTP verification & password reset, 18+ confirmation with unbundled DPDP consents, profile avatar upload/delete (`safora/avatars`), and 7-day admin-approved deletion requests (`010_deletion_requests_and_profile_photo.sql`).
2. **Community hazard reporting.** 11 categories (including `damaged_bridge`), severity 1–5, unique `present`/`cleared` confirmations, reporter trust score, duplicate linking, EXIF sanity warning, camera/gallery photos, rate limiting, offline queue, and place safety audits.
3. **Safety score, weather & routing.** 0–100 score with per-category decay, Open-Meteo rain multiplier and Home `WeatherGreetingCard` fallback, USGS earthquake advisories, NDMA Sachet RSS poller (`POST /api/internal/sachet-check`), BIS seismic-zone weighting, PostGIS DBSCAN clustering, key-free Esri `World_Street_Map` basemap (dark CSS inversion for Dark Canvas, full color for Street Map) across web & mobile, proxied Photon/MapTiler search v2 with curated Dehradun places, per-mode routing adapter (`Stadia/Valhalla → ORS → FOSSGIS OSRM`), safest-route ranking, voice/haptic turn-by-turn guidance, and OSM safe places + verified safe stops.
4. **Safe Walk & escalation.** Simplified `SafeWalkScreen` (SOS / Hold to Complete / Cancel), corridor monitoring (default `CORRIDOR_THRESHOLD_METERS=150`, range 20–1000 m), guardian handshake (`pending → accepted → revoked`), Walk with Me, Check-In Timer, Scheduled Walk reminders, Battery Dead-Man's Switch, full server watchdog (deviation, lost contact, overdue, check-in miss), 3-tier escalation ladder, and Kotlin foreground service.
5. **Guardian SOS, triggers, chat & medical card.** One-tap SOS, notification action, Quick Settings tile, widget, shake, opt-in volume pattern (`VolumePanicAccessibilityService` in `apk` flavor; `SEND_SMS` / `SmsSentReceiver` intentionally removed), dual-pipe 30-second audio, siren/stealth mode, per-user calculator duress PIN & chat duress codeword with encrypted server backup (`011_encrypted_safety_codes.sql`, `AES-256-GCM` via `MEDICAL_CARD_ENC_KEY`, `GET/PUT /api/users/me/safety-codes`, Keychain sync + eye reveal toggle in Settings), staged chat (`CHT-1..4`, 5th bottom tab), and AES-256-GCM encrypted emergency medical card (`medical_cards`).
6. **Administration & moderator operations.** Role split (`'user' | 'moderator' | 'admin'`), moderator PII masking, `GET /api/abuse-flags/mine`, admin-only `POST /api/users` (`staff-welcome` with redacted vars) + `role-updated` email, abuse-flag queue, SOS dispatch timeline (assign responder, notes, callback log, false alarm; live evidence audio auto-play disabled + `AudioPlayer` fixes), non-certified evidence packet (JSON/PDF), response-time analytics & CSV export, advisories (manual + USGS earthquakes + NDMA Sachet), safe stops management, and diagnostics.

## Technology Stack

| Layer | Technology |
|---|---|
| Mobile | React Native 0.87.1 (Hermes, New Architecture), React 19, TypeScript, Zustand, `react-native-keychain`, native Kotlin foreground service, custom `LanguageContext.tsx` + `translations.ts` (EN/HI) |
| Map & routing | Key-free Esri `World_Street_Map` in Leaflet WebView (dark CSS inversion for Dark Canvas, full color for Street Map) across web & mobile; backend-proxied Photon + MapTiler fallback search; Stadia/ORS/FOSSGIS OSRM routing adapter |
| Backend | Node.js 22+, Express 5, TypeScript, Zod, Socket.IO 4.8, `pg`, custom `scripts/migrate.ts` runner |
| Database | PostgreSQL 15+ with PostGIS (Neon), 32 app/migration tables (35 total in Neon incl. 3 PostGIS built-ins) across 11 SQL migrations (`001`–`011`, through `011_encrypted_safety_codes.sql`), GiST spatial indexes |
| Admin console | React 19, Vite 6, Tailwind CSS 3.4, Recharts |
| Services | Firebase Cloud Messaging, Cloudinary, Google Sign-In, Brevo (SMTP + HTTPS API), Open-Meteo, USGS, NDMA Sachet RSS |
| Quality | Jest, Vitest, React Test Renderer, GitHub Actions (CI + gitleaks + non-blocking npm audit) |

Details and versions: [`docs/v1/tech-stack.md`](docs/v1/tech-stack.md).

## Repository Structure

```text
safora/
├── apps/
│   ├── backend/            Express + TypeScript API, Socket.IO gateway, watchdog (port 5000)
│   │   └── src/            config, controllers, middleware, repositories, routes, services, sockets, __tests__
│   ├── frontend/           React + Vite + Tailwind admin console (port 5173)
│   │   └── src/            components, context, pages, services, __tests__
│   └── mobile/             React Native application
│       ├── android/        Gradle project, Kotlin SafeWalkService (arm64-v8a)
│       ├── src/            screens, components, navigation, services, store, theme
│       └── __tests__/
├── packages/
│   └── shared-types/       Shared TypeScript interfaces
├── docs/                   Documentation (v1, v2, v3), field checklist, synopsis
├── .github/                CI workflows
├── .husky/                 Git hooks
├── render.yaml             Render deployment blueprint
└── README.md
```

## Quick Start

### Prerequisites
- Node.js 22.11 or later and npm
- PostgreSQL 15+ with the `postgis` extension (for example on Neon)
- Android SDK (`compileSdk 37` / `targetSdk 36`), NDK `27.1.12297006`, OpenJDK 17

### Install and run

```bash
npm install                       # from the repository root

# Backend (API at http://localhost:5000/api, health at /api/health)
cd apps/backend && npm run dev

# Admin console (http://localhost:5173)
cd apps/frontend && npm run dev

# Mobile: in two terminals
cd apps/mobile && npm start -- --reset-cache
cd apps/mobile && npm run android
```

### Tests

```bash
npm test                # 35 suites, 300 tests (backend 21/220, frontend 3/15, mobile 11/65)
```

### Build an Android package

```bash
cd apps/mobile/android
./gradlew assembleApkDebug        # standalone APK flavor debug build
./gradlew assembleApkRelease      # signed full APK flavor (VolumePanicAccessibilityService only; no SEND_SMS)
./gradlew bundlePlayRelease       # signed Google Play AAB (no AccessibilityService or SEND_SMS)
```

On Windows use `gradlew.bat` or `.\gradlew`. Flavor outputs are written under `apps/mobile/android/app/build/outputs/apk/apk/release/` and `apps/mobile/android/app/build/outputs/bundle/playRelease/`. Full instructions, environment variables and troubleshooting are in [`docs/setup.md`](docs/setup.md).

## Scope

- **Version 2.0.0 complete:** Phases 0–8 implemented (131 OpenAPI paths / 146 operations, 32 app/migration tables / 35 total in Neon incl. 3 PostGIS built-ins across 11 SQL migrations `001`–`011`, 35 test suites / 300 tests: backend 21/220, frontend 3/15, mobile 11/65).
- **Deferred / external items:** `TRK-6` web tracking link, `ADM-5` municipal CAD connector, `MAP-2` hosted PMTiles packs, `AGE-2` dormant `parent_links` (awaiting legal review), and `PUB-1..5` (privacy policy, grievance officer, paid always-on hosting, backups, legal review).
- **Version 3 (research):** AI safe-route recommendation, offline Bluetooth or Wi-Fi Direct messaging, AI hazard classification from photos, and voice-activated SOS.

## Known Limitations (V1)

Android only; the three travel modes share one road geometry; the guardian model has no acceptance step; the free-tier backend can sleep when idle; sessions use a seven-day token. These and the plan to address them are documented in [`docs/v1/README.md`](docs/v1/README.md).

## Licence and Attribution

Developed as an academic Minor Project-I at the School of Engineering and Computing (SoEC), Dev Bhoomi Uttarakhand University (DBUU), Dehradun. All rights are reserved by the project authors and the institution.
