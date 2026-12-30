# Safora V2 Feature Audit

> **Scope:** Version 2 features **only** (V1 baseline excluded). Verified against the repository and test suites on **30 December 2026** (`v2.0.0`, branch `update`).

## Snapshot

| Metric | Current Value |
|---|---|
| V2 Code Status | **All buildable V2 features implemented (Phases 0–9)** |
| Automated Tests | **37/37 suites, 320/320 tests passing** (backend `23/240`, frontend `3/15`, mobile `11/65`) |
| DB Migrations | **14 SQL files** (`001`–`014_notification_journey_id.sql`), **34 app tables** (+3 PostGIS built-ins) |
| Email Templates | **17 Brevo templates** (all actively wired) |
| Android Release | `applicationId "in.amankunwar.safora"`, `compileSdk 37` / `targetSdk 36`, flavors `play` & `apk` |

---

## 1. Implemented V2 Features

### A. Security, Privacy & Trust

| ID | Feature | Notes |
|---|---|---|
| `SEC-1` | Geocoding proxy & key hygiene | Backend proxies `/api/geo/search`; MapTiler key removed from client; `gitleaks` CI check |
| `SEC-2` | Public report PII redaction | Strips `userId`, email, phone; optional display name toggle; forced anonymity on sensitive categories |
| `SEC-3` | `report_confirmations` | Unique per user/report (`present` / `cleared`), blocks self-confirmation, auto-resolve on threshold |
| `SEC-4` | Honest safety copy & 112 notice | Clear `"not a replacement for 112"` disclaimer across app |
| `SEC-5` | Session hardening | 15m JWT + 30d rotating refresh tokens in Keychain, `token_version` revocation, logout all devices |
| `SEC-6` | Account deletion & avatar | 7-day admin-reviewed deletion (auto signs out all sessions), avatar upload/delete |
| `SEC-7` | Encrypted duress PIN & codeword | AES-256-GCM server backup (`011_encrypted_safety_codes.sql`) + Keychain sync & reveal toggle |
| `SEC-8` | Persistent wired settings | All toggles persisted and wired to live behavior |
| `SEC-9` | Real admin data | Sample/mock data removed or clearly separated (drill alerts gated by owner) |
| `SEC-10` | Moderator role & abuse flags | `'user' \| 'moderator' \| 'admin'`, moderator PII masking, `abuse_flags` queue (`409` on re-review) |
| `AGE-1` | 18+ age gate & consents | Sign-up confirmation (`age_confirmed_18_plus`, `consents`, `terms_accepted_at`) |
| `MED-1` | Encrypted Medical Card | AES-256-GCM (`medical_cards`), shown only during active SOS, audit-logged |

### B. Accounts & Email

| ID | Feature | Notes |
|---|---|---|
| `ACC-1` | `Mailer` abstraction & outbox | Brevo SMTP + HTTPS API fallback, `email_outbox`, daily-cap guard, bounce webhook |
| `ACC-2` | Welcome & email verification | 6-digit OTP; welcome email on verification & first-time Google Sign-In |
| `ACC-3` | Forgot/reset password & sign out all | OTP reset, password-change rotates sessions, logout-all revokes all devices |
| `ACC-4` | Security & account notices | 17 templates wired incl. `password-changed`, `email-changed` (+ OTP to new email), `new-device-login`, `sos-escalation-notice`, `account-deletion-*` |

### C. Tracking, Watchdog, SOS & Triggers

| ID | Feature | Notes |
|---|---|---|
| `ACC-5-lite` | Verified guardian handshake | `pending → accepted / declined / revoked`, email-verified Safora accounts, in-app + FCM + email on invite/accept/decline/leave |
| `TRK-1` | `journey_breadcrumbs` | Persists each update, `last_seen_at`, lateral latest `(battery, speed)` for admin & escort views; mobile uses `FusedLocationProviderClient` w/ `LocationManager` fallback + adaptive 4s/20s heartbeat sampling |
| `TRK-2` | Mobile Socket.IO client | JWT auth, room rejoin, single-flight token refresh on auth error |
| `TRK-3` | Admin live radar | Real data, live audio autoplay OFF, on-demand playback + Voice Clarity DSP |
| `TRK-4` | Full watchdog engine | Deviation, lost-contact, overdue, and check-in rules with soft notices & `confirm-safe` |
| `TRK-5` | Check-in timer | Countdown ticker, extend, confirm safe (`checkin_ok`), guardian picker (`contactIds`), `checkin_due` vs `checkin_missed` |
| `TRK-6` | Guardian web live-tracking links | `tracking_links` (`013`), SHA-256 token hash, `TrackWalkPage` (5s HTTP polling, dark tiles), 7-day retention |
| `TRK-9-lite` | Fan-out & delivery ledger | FCM + in-app inbox (`journey_id`, `acked_by_me`), `alert_deliveries`, `"I'm on it"` & all-clear |
| `TRK-10` | Battery dead-man's switch | Low-battery warning repeats on drops with guardian notice & deep-link |
| `TRK-11` | 3-tier escalation ladder | `sos_escalation_state` tiered delivery with `sos-escalation-notice` emails |
| `TRK-12` | "Walk with me" mode | Lightweight guardian-accompanied journey |
| `TRK-13` | Scheduled/recurring walks | Create, **edit**, pause/resume, delete, reminder notifications |
| `TRG-1` | Native Kotlin trigger core | Keystore-backed token store + native HTTPS SOS sender (`NativeSosSender.kt`) |
| `TRG-2` | Guard foreground service | Persistent shake detection (`maxReportLatencyUs = 0`, 2s window), `onTaskRemoved` + guarded `onDestroy` `1.5s` restart alarm, boot receiver, battery checklist |
| `TRG-3` | Widget, Quick Tile & actions | Home screen widget, Quick Settings tile, notification triggers |
| `TRG-4` | Volume-pattern trigger | `VolumePanicAccessibilityService` (`apk` flavor only; opt-in) |
| `TRG-5` | Shake trigger | Opt-in 3-shake trigger via Guard Mode |
| `TRG-6` | Hardware/background SOS audio | Direct start when BAL-exempt, else `BigTextStyle` prompt (`Record Audio Now` / `Dismiss`), 15s WAV grace window, failed native WAV retry queue |
| — | Quick SOS floating button | `QuickSosButtonAccessibilityService` (`apk` flavor only; live enabled badge in Settings) |

### D. Map, Routing, Search & Environmental Hazards

| ID | Feature | Notes |
|---|---|---|
| `MAP-1` | Key-free basemap | Esri `World_Street_Map` (CSS dark inversion in dark mode, full color in light/street mode) |
| `MAP-3` | Search v2 | Backend proxy, bounding-box tiers, curated Dehradun places, caching |
| `MAP-4` | Multi-mode routing | `Stadia → ORS → OSRM` adapter; `walk`, `bicycle`, `bike`, `scooter`, `car`; dedicated SVG map markers |
| `MAP-5` | Turn-by-turn navigation | Voice guidance, earphone-only/haptic options, re-routing |
| `MAP-6` | Safest route scoring | Ranks route polyline against active hazards (not user point); dynamic `exclude_polygons` remains blocked on free APIs (see §2) |
| `MAP-7` | Safe places overlay | `/api/safe-places/nearby` + 30-min cached Overpass fallback |
| `MAP-7b` | Verified Safe Stops | Create, full edit (**incl. coordinates & map relocation**), activate/deactivate in Safety Ops console |
| `MAP-8` | Hazard proximity push | Geohash FCM topics (`hazard_<geohash>`), updated from Home, Map & Safe Walk |
| `MAP-9` | Decay & confirmations | Category half-lives + `"still there / cleared"` community votes |
| `MAP-9c` | Reporter trust score | Recomputed from confirmations & moderation outcomes |
| `MAP-9d` | Duplicate detection | Near-duplicate flagging & clustering |
| `MAP-9e` | Photo EXIF sanity check | Weak-signal EXIF flag stored on `reports` |
| `WX-1` | Weather overlay | Open-Meteo proxy + animated `WeatherGreetingCard` on Home with offline fallback |
| `WX-2` | Earthquake advisories | USGS poller (`/api/internal/quake-check`) |
| `WX-3` | Seismic-zone weighting | Static BIS seismic-zone multiplier |

### E. Chat

| ID | Feature | Notes |
|---|---|---|
| `CHT-1` | Journey & SOS threads | Dedicated 5th tab `Chat`; push taps auto-open the exact thread |
| `CHT-2` | 1:1 accepted-contact DM | Read receipts (blue ticks), block, mute, delete, report, rate limits, quick replies |
| `CHT-3` | Voice notes & images | Stop + preview/confirm voice note bar, size/duration caps, signed URLs |
| `CHT-4` | Duress codeword in chat | Silent decoy bubble + silent SOS & mic capture (if permission granted) |

### F. Admin Operations, Support & Local Fit

| ID | Feature | Notes |
|---|---|---|
| `ADM-1` | Dispatch workflow | Assign responder, notes, callback log, false alarm, live timeline & delivery refresh |
| `ADM-3` | Analytics & CSV export | Time-of-day heat map, guardian ack metrics, Blob-safe CSV export |
| `ADM-4` | Forensic evidence packet | JSON + PDF dossier export, audit-logged |
| `ADM-5` *(partial)* | Manual CAP 1.2 XML export | `GET /api/sos/:id/cap` downloadable from SOS Alerts page (live 112 webhook still blocked; see §2) |
| `LOC-1` | English & Hindi (EN/HI) | `LanguageContext` + expanded `translations.ts` across tabs, Home, Weather Card, Alert Center, Report Problem, Check-in/Scheduled, Chat, Settings, and TTS voice |
| `LOC-2` | Uttarakhand hazard categories | 11 categories incl. `damaged_bridge`, matching icons across form/filter/map |
| `LOC-3` | Advisories & Sachet RSS | Admin advisory publish (FCM push to `advisory-uttarakhand`) + `/api/internal/sachet-check` |
| `LOC-4` | Place audit ratings | `/api/place-audits` + summary in Safety Ops console |
| `LOC-5` | Vibration-only alerts | Accessibility vibration patterns |
| `PUB-3` *(code)* | Moderation queues & blocks | Hazards, `abuse_flags` (with **reported chat message context preview** for `[chat_msg:{id}]`), global **Chat & Guardian Block Lists** tab (`GET /api/abuse-flags/blocks`), and `support_reports` |
| `PUB-5` | In-app support reports | `support_reports` (`013`), mobile **New Report / My Reports** tabs, admin `In Progress`/`Resolve`/`Dismiss`/`Reopen`, user push notification on update |
| — | Alert Center delete & Clear All | `DELETE /api/notifications/:id`, `POST /api/notifications/delete-batch`, `DELETE /api/notifications` + long-press multi-select & `Clear` button |
| — | Realistic Weather Card | Multi-stop sky bands, golden hour, crescent moon, volumetric clouds, branching lightning, 3-depth rain/snow, fog banks, wind/precip readouts |

### G. Engineering & Retention

| ID | Feature | Notes |
|---|---|---|
| `ENG-1` | SQL migration runner | Custom idempotent `scripts/migrate.ts` (`001`–`014`), mirrored in `initDatabase()` |
| `ENG-4` | GitHub Actions CI | Builds, typechecks, unit tests, informational `npm audit`, `gitleaks` |
| `ENG-5` | Logs, health, Crashlytics & Sentry | Structured logs + DB-checking `/api/health` (`503 degraded`), Firebase Crashlytics (mobile, release-only, zero PII), `@sentry/node` (backend `5xx`/crashes, DSN-gated, PII scrubbed) |
| `ENG-8` | Automated DB backup workflow | Weekly AES-256 encrypted Postgres 18 `pg_dump` (`.github/workflows/db-backup.yml`) + restore guide (`db-backup-and-restore.md`); GitHub Secrets & periodic restore drill remain ops |
| `ENG-6` | OpenAPI spec | `apps/backend/src/docs/openapi.yaml` (138 paths) |
| `ENG-7` | App update check & signing | `/api/app/version`, permanent release keystore, ProGuard/R8 |
| — | Automated DB retention | `RetentionService.purgeAllExpired()` (30d breadcrumbs, 1d OTP, 7d refresh tokens & tracking links, 30d/90d outbox, 90d resolved SOS anonymization) |

---

## 2. Dropped / Deferred Right Now (Cannot Do in Free Code)

| ID / Item | Status | Real Reason / Blocker |
|---|---|---|
| `PUB-1` Legal docs | Deferred (non-code) | Final Terms of Use, Privacy Policy & named grievance officer contact needed before public launch |
| `PUB-2` Always-on hosting | Deferred (cost) | Free Render sleeps after 15m idle; free Neon suspends after 5m (`100 CU-hr/mo` cap) — paid plan needed to eliminate cold-start SOS delay |
| `PUB-3` *(ops)* Moderation staffing | Ops external | Code queues, message context preview & block lists are built; human staffing & SLAs are external |
| `PUB-4` Legal review | Deferred (non-code) | DPDP Act review required for minors, chat/media, audio recording, and final retention periods |
| `AGE-2` Teen Mode | Dormant / dropped for now | `parent_links` table exists; intentionally inactive until `PUB-4` legal review completes |
| `ADM-5` Live 112 ERSS / CAD | Blocked (external) | Manual CAP 1.2 XML export is built; live dispatch webhook requires official government/police authorization & credentials |
| `MAP-2` Offline PMTiles packs | Dropped / deferred (cost) | Hosting full Uttarakhand PMTiles region packs requires object storage + CDN bandwidth outside free tiers |
| `MAP-6` `exclude_polygons` | Blocked (free API) | Free routing tiers (`Stadia`/`ORS`/`OSRM`) cap or disallow per-request hazard polygon exclusion *(hazard-scored ranking is live)* |
| `ENG-5` Crash reporting (external accounts) | Code complete / keys external | Firebase Crashlytics (mobile) & `@sentry/node` (backend, DSN-gated no-op) are wired in code; enable Crashlytics in Firebase & set `SENTRY_DSN` in Render |
| Binary/inactive purges | Deferred on `PUB-4` | DB retention is automated; Cloudinary SOS audio deletion & 24-month inactive-account deletion await legal retention sign-off |
| `ENG-2` Large-screen refactor | Dropped for now | Internal splitting only — high regression risk with no user-facing benefit |
| `ENG-3` Maestro E2E | Needs physical devices | Requires multi-device real-phone runs (outside automated Jest/Vitest) |
| `ENG-8` DB restore drill | Workflow built / ops test pending | Automated weekly encrypted backup workflow (`.github/workflows/db-backup.yml`) is implemented; GitHub Secrets & one-time restore drill (`db-backup-and-restore.md`) remain ops |
| Play Store / iOS release | Cost / hardware | Play Console costs \$25 one-time (and restricts Accessibility); iOS needs macOS/Xcode + \$99/yr Apple Developer |
| Sideloaded Accessibility | OS / UPI policy | India Play Protect blocks sideloaded APKs declaring `BIND_ACCESSIBILITY_SERVICE` and UPI apps pause when enabled (`play` flavor ships clean without them) |
| Biometric app lock | Not built | Not part of V2 roadmap items; no biometric library installed |

---

## 3. Dropped V2 Features & Why

| Feature / ID | Why Dropped |
|---|---|
| `TRK-7` Telegram bot | Product decision **Y3**: no Telegram dependency; guardians use the Safora app directly (+ web link `TRK-6` and manual SMS composer) |
| `volunteer_responder` role | Depends on external institutional/volunteer adoption outside solo-developer scope |
| `org_admin` & aggregate org data | Institution-scoped multi-tenant features dropped; depends on external college/org partnerships |
| `ADM-2` Campus console & campus pilot | Replaced by the broader public admin console + 5–8 person closed beta (no campus data available, decision **Y8**) |
| `TRK-8` Auto `SEND_SMS` / `SmsSentReceiver` | Intentionally removed even from `apk` flavor to avoid SMS permission flags/Play Protect blocks; manual `sms:` composer retained |
| Group / public / stranger / any-file chat | Out of scope for safety & moderation (contacts-only text, voice notes & images only) |
| Admin live audio autoplay | Intentionally disabled per operator request; buffered slices & master WAV remain playable on demand |
| MapLibre GL fallback code | Dead unused code removed from `OpenMapView.tsx` in favor of Esri `World_Street_Map` |
