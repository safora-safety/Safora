# Safora Documentation – Version 2 (Product)

> **Status: Implemented (V2 Phases 0–9, version `2.0.0`).** V2 builds on [`../v1/`](../v1/README.md), the frozen V1 baseline. All buildable V2 items are now implemented in the repository, including `TRK-6` (guardian web live-tracking links), `PUB-5` (in-app "Report a Problem" queue), `MAP-8` (client geohash proximity push), `sos-escalation-notice` / `new-device-login` email triggers, extended DB retention purges, and manual OASIS CAP 1.2 XML export (`/api/sos/:id/cap`).
>
> **Updated December 2026:** Added migration `013_support_reports_and_tracking_links.sql`, split Accessibility services in the `apk` flavor into `Safora Volume Trigger` + `Safora Quick SOS Button` (excluded in `play` flavor for Play Protect & UPI compatibility), switched `applicationId` to `in.amankunwar.safora`, replaced `CallStyle` audio fallback with `BigTextStyle` (`Record Audio Now` / `Dismiss`), removed unused MapLibre code in `OpenMapView.tsx`, and added the explicit real-world blockers table below.

## What V2 Changes

V1 ships a deviation-only watchdog, a minimal guardian model without an accept step, no e-mail, no session hardening, no OpenFreeMap, no chat, and the existing MapTiler-based map and search. V2 replaces or extends every one of these.

```mermaid
flowchart LR
    V1["V1 (complete)<br/>deviation watchdog,<br/>simple guardians,<br/>live audio"] --> M1["M1 Trust fixes"]
    M1 --> M2["M2 Map quick wins"]
    M2 --> M3["M3 Server-side escalation<br/>and guardian handshake"]
    M3 --> CB(["Closed beta"])
    CB --> M4["M4 Accounts for the public"]
    M4 --> PB(["Public beta"])
    PB --> M5["M5 Routing and voice"]
    M5 --> M6["M6 No-unlock triggers"]
    M6 --> PV1(["Public v1"])
    PV1 --> M7["M7 Chat"]
    M7 --> M8["M8 Local fit and readiness"]
```

## Document Index

| Document | Contents |
|---|---|
| [`roadmap.md`](./roadmap.md) | Work items, capacity, milestones and gates, cut list, risks, open questions |
| [`architecture-decisions.md`](./architecture-decisions.md) | ADR-001 to ADR-018: every major technical decision and its reasoning |
| [`migration-plan.md`](./migration-plan.md) | How to move a running V1 system to V2 safely: data steps, switches, rollout and rollback |
| [`api.md`](./api.md) | Index of the endpoints and events introduced in V2 |
| [`database.md`](./database.md) | Index of the tables and columns introduced in V2, with a relationship diagram |
| [`safety-and-tracking.md`](./safety-and-tracking.md) | Guardians, alert fan-out, full watchdog, check-in timer, tracking link, on-device SMS, no-unlock triggers, staged chat, forensic PDF and CAD connector |
| [`map-routing-search.md`](./map-routing-search.md) | OpenFreeMap basemap, offline packs, search v2, per-mode routing, voice guidance, safest route, safe places, hazard alerts, trust score, duplicate detection |
| [`environmental-hazards.md`](./environmental-hazards.md) | Weather overlay (Open-Meteo), earthquake advisories (USGS), static seismic-zone weighting |
| [`accounts-email-local.md`](./accounts-email-local.md) | Brevo e-mail, session hardening, account deletion, age policy, Hindi, Uttarakhand content, admin operations, medical card, moderator role |
| [`security-privacy-compliance.md`](./security-privacy-compliance.md) | Threat model, data inventory, DPDP mapping (including children's data), anti-coercion rules, public-launch checklist |
| [`testing-and-beta.md`](./testing-and-beta.md) | Device matrix, scenario tests, CI gates, closed beta plan |
| [`db-backup-and-restore.md`](./db-backup-and-restore.md) | Weekly AES-256 encrypted GitHub Actions backups & Neon restore-test guide |
| [`references.md`](./references.md) | Every external source, `[R1]` to `[R72]`, and what is still to verify |

## Current Implementation Notes

- **Migrations:** custom idempotent runner (`apps/backend/scripts/migrate.ts`), 14 SQL files (`001_report_confirmations_and_abuse_flags.sql` through `014_notification_journey_id.sql`); adds `support_reports` (`PUB-5`), `tracking_links` (`TRK-6`), and notification `journey_id`.
- **Email templates:** 17 Brevo templates wired (including `sos-escalation-notice` and `new-device-login`).
- **Phase 9 ops:** `TRK-6` guardian web tracking links, manual OASIS CAP 1.2 XML export (`/api/sos/:id/cap`), and `PUB-3` moderation queues/block lists are implemented in code (moderation staffing & SLAs remain external).
- **Roles:** `'user' | 'moderator' | 'admin'`.
- **Hazard categories:** 11 categories including `damaged_bridge`.
- **Map basemaps:** active client default/street basemap is key-free Esri `World_Street_Map` (`.dark-canvas-tiles` CSS inversion in dark mode, full color in light/street mode); unused MapLibre GL code was removed from `OpenMapView.tsx`.
- **Mobile navigation & weather:** 5th bottom tab `Chat` (`ChatScreen.tsx`); `SafeWalkScreen.tsx` keeps the 3 bottom controls (SOS, Hold to Complete, Cancel) plus a floating `Share Live Link` icon button during active walks. Home shows animated `WeatherGreetingCard` with direct Open-Meteo fallback.
- **Notifications & push topics:** `safety_alerts_v2` high-priority channel; foreground notifications render in Android's tray via `SafeWalkServiceModule.showLocalNotification`; mobile subscribes to `advisory-uttarakhand` (manual admin, USGS, and Sachet pushes) and `hazard_<geohash>` (nearby severity 4–5 reports).
- **Observability & backups:** Firebase Crashlytics (`@react-native-firebase/crashlytics@26.4.2`, release-only, zero PII) on mobile; `@sentry/node` (`5xx`/crashes, DSN-gated no-op, PII scrubbed) on backend; weekly AES-256 encrypted Postgres 18 `pg_dump` workflow (`.github/workflows/db-backup.yml`, 30-day artifact retention).
- **Adaptive Fused Location:** `SafeWalkService.kt` uses Google Play Services `FusedLocationProviderClient` (`play-services-location:21.3.0`) with automatic `LocationManager` fallback, sampling at `4s` (`PRIORITY_HIGH_ACCURACY`) when moving/during SOS audio and `20s` heartbeat (`0m` min distance, `PRIORITY_BALANCED_POWER_ACCURACY`) when stationary for `60s`.
- **Android distribution:** `applicationId "in.amankunwar.safora"`, permanent release keystore signing. **`play` flavor** excludes Accessibility services to avoid India's Play Protect Enhanced Fraud Protection block and UPI/banking app conflicts; **`apk` flavor** keeps opt-in `Safora Volume Trigger` and `Safora Quick SOS Button` separately.

### Still Blocked Outside Code (Real Problems)

| Item | Real Problem / Blocker |
|---|---|
| **`PUB-2` Always-on hosting** | Free Render sleeps after 15 min idle and free Neon suspends after 5 min (100 CU-hr/mo cap). Eliminating cold-start latency on first SOS requires a paid always-on backend + DB plan. |
| **`PUB-4` Legal review & `AGE-2` Teen Mode** | India's DPDP Act requires verifiable parental consent and legal review for under-18 tracking, audio recording, and chat. `parent_links` stays safely dormant until qualified legal review completes. |
| **`ADM-5` Live 112 ERSS / CAD integration** | Manual OASIS CAP 1.2 XML export (`/api/sos/:id/cap`) is implemented, but real-time dispatch into 112 ERSS requires official government/police authorization and credentials. |
| **`MAP-2` Hosted PMTiles offline packs** | Building/serving full Uttarakhand PMTiles region packs requires object storage / CDN hosting costs and bandwidth outside free tiers. |
| **`MAP-6` `exclude_polygons` routing** | Free routing tiers (Stadia / ORS / OSRM) cap or disallow dynamic hazard-polygon avoidance per request; upgrading needs paid routing or self-hosted Valhalla. |
| **Android `AccessibilityService` on sideloaded APKs** | Google Play prohibits non-disability apps from using `AccessibilityService`; in India, Play Protect Enhanced Fraud Protection blocks sideloaded APKs declaring `BIND_ACCESSIBILITY_SERVICE`, and PhonePe/GPay/bank apps pause when any sideloaded Accessibility service is ON. Use the `play` flavor for everyday users (Shake, Widget, Quick Settings Tile, Lock-screen SOS). |
| **Google Play Store publishing** | Requires a \$25 one-time Play Console registration fee (free alternatives: Indus Appstore, Samsung Galaxy Store, GitHub Releases). |
| **iOS app** | Requires macOS/Xcode build hardware and a \$99/yr Apple Developer Program membership. |
| **Cloudinary SOS audio & 24-month inactive-account purges** | Database retention purges are implemented (`RetentionService.purgeAllExpired`), while binary Cloudinary deletion and inactive-account removal remain manual until `PUB-4` legal retention periods are confirmed. |
| **`ENG-3` Maestro E2E & `ENG-8` DB restore drill** | Requires physical multi-device test runs; weekly encrypted backup workflow is built (`db-backup.yml`), while one-time restore verification in a temp Neon branch remains an ops step. |

## Status Labels

✅ verified in code or review · 📄 documented only · 🔬 needs a test or check · 🗓 planned.

Sizes: **S** about 1.2 to 1.5 focused days · **M** about 4 to 5 · **L** about 9 to 12 · **XL** about 19 to 25.
