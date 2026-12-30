# Project Status

| | |
|---|---|
| **Date** | December 2026 |
| **Version** | **V2 complete (`2.0.0`, Phases 0–9)** |
| **Next** | Real-world launch blockers (`PUB-2`, `PUB-4` legal review, govt 112 ERSS auth) and V3 research |

## 1. Summary

Version 2.0.0 (Phases 0–9) is **complete**. All buildable product, security, tracking (`TRK-6` web links), support (`PUB-5`), proximity push (`MAP-8`), retention, email, routing, chat, environmental hazard, medical card, and manual CAP 1.2 export items are implemented. Only genuinely non-code / external items remain open (documented with the real problem behind each in [`docs/v2/README.md`](./v2/README.md#still-blocked-outside-code-real-problems)).

## 2. Module Scorecard

| # | Module | State | Key Implementation |
|--:|---|:---:|---|
| 0 | Trust fixes & migration runner | ✅ Complete | Custom `scripts/migrate.ts`, `report_confirmations` (`present`/`cleared`), `abuse_flags`, strict DTO redaction, OpenAPI docs |
| 1 | Accounts, e-mail & session hardening | ✅ Complete | Brevo SMTP/API mailer (real Safora PNG logo in all 17 templates, `staff-welcome` with redacted vars, `role-updated` email) + bounce webhook (`/api/webhooks/brevo`), OTP codes, 15m JWT + 30d rotating refresh tokens in Keychain, profile avatar upload/delete (`safora/avatars`) + 7-day admin-approved deletion requests (`010_deletion_requests_and_profile_photo.sql`) |
| 2 | Guardian handshake & escalation ladder | ✅ Complete | `pending → accepted → revoked` guardian invites, 3-tier `sos_escalation_state`, `alert_deliveries`, `/api/sos/:id/ack`, `/api/sos/:id/sms-status` |
| 3 | Full watchdog, check-ins & triggers | ✅ Complete | Deviation/lost-contact/overdue/check-in rules, `/api/checkins`, `/api/scheduled-walks`, `walk_with_me`, simplified `SafeWalkScreen` (SOS / Hold to Complete / Cancel), battery warnings, no-unlock triggers (`VolumePanicAccessibilityService` in `apk` flavor; `SEND_SMS` / `SmsSentReceiver` intentionally removed) |
| 4 | Map, search v2, routing & voice | ✅ Complete | Key-free Esri `World_Street_Map` (dark CSS inversion for Dark Canvas, full color for Street Map) across web & mobile, proxied `/api/geo/search` + curated Dehradun places, `/api/route` adapter (`Stadia → ORS → OSRM`), safest route, TTS/haptic guidance |
| 5 | Chat (`CHT-1..4`) | ✅ Complete | 5th bottom tab `Chat`, walk/SOS threads, accepted-contact DMs, voice notes & images, client-side duress codeword with encrypted server backup (`011_encrypted_safety_codes.sql`) |
| 6 | Medical card, consent & i18n | ✅ Complete | AES-256-GCM `medical_cards` (`/api/medical-card`), encrypted safety codes backup (`011_encrypted_safety_codes.sql`, `GET/PUT /api/users/me/safety-codes`, Keychain sync + eye reveal toggle in Settings), `staff_audit_log`, 18+ & unbundled consents, custom `LanguageContext.tsx` + `translations.ts` (EN/HI), vibration patterns |
| 7 | Admin & moderator ops | ✅ Complete | `'user' | 'moderator' | 'admin'` split, moderator PII masking, `GET /api/abuse-flags/mine`, admin-only `POST /api/users`, abuse-flag queue, SOS timeline/assign/notes/callback/false-alarm (live evidence audio auto-play disabled + `AudioPlayer` fixes), non-certified evidence packet (JSON/PDF), analytics CSV |
| 8 | Environmental hazards & release polish | ✅ Complete | `/api/weather` (Open-Meteo w/ live `sunrise`/`sunset`/`is_day` + time-of-day animated `WeatherGreetingCard`), `/api/internal/quake-check` (USGS), `/api/internal/sachet-check` (NDMA Sachet RSS poller), BIS seismic-zone weighting, `/api/safe-places/nearby`, `/api/place-audits`, `/api/app/version`, `apk`/`play` flavors, R8/ProGuard enabled, Firebase Crashlytics (mobile), Sentry (backend, DSN-gated), Fused Location Provider + adaptive heartbeat sampling, weekly AES-256 DB backup workflow |
| 9 | Live tracking links, support & CAP export | ✅ Complete | `TRK-6` guardian web links (`tracking_links`, `TrackWalkPage`), `PUB-5` `support_reports` queue, manual CAP 1.2 XML export (`/api/sos/:id/cap`), `PUB-3` moderation queues & block lists (staffing external) |

## 3. Quality Figures

| Measure | Value |
|---|---|
| Automated tests | 37 suites, 320 tests passing (backend 23/240, frontend 3/15, mobile 11/65) |
| Historical field baseline | 143 V1 field cases in 18 areas |
| Database schema | 14 SQL migrations (`001` through `014_notification_journey_id.sql`; 34 app tables + 3 PostGIS built-ins) |
| Email templates | 17 Brevo templates (all actively wired) |
| Hazard categories | 11 categories (including `damaged_bridge`) |
| Android SDK & version | `compileSdk 37` / `targetSdk 36`, `applicationId "in.amankunwar.safora"`, version `2.0.0`, flavors `apk` & `play` |
| Observability & backups | Firebase Crashlytics (mobile, release-only, zero PII), Sentry (backend `5xx`/crashes, DSN-gated, PII scrubbed), weekly AES-256 encrypted `pg_dump` workflow (`.github/workflows/db-backup.yml`) |
| Location tracking | `FusedLocationProviderClient` (`play-services-location:21.3.0`) w/ `LocationManager` fallback + adaptive sampling (4s active / 20s stationary heartbeat; forced active during SOS/audio) |
| CI & supply chain | GitHub Actions (shared-types, backend without `--passWithNoTests`, frontend, mobile, gitleaks, informational `npm audit`, weekly encrypted DB backup; Dependabot removed) |

## 4. Still Blocked Outside Code (Real Problems)

| Item | Real Problem / Blocker |
|---|---|
| `PUB-2` always-on hosting | Free Render/Neon sleep on idle (100 CU-hr/mo cap); requires paid plan |
| `PUB-4` legal review & `AGE-2` teen mode | DPDP Act requires verifiable parental consent & legal review; `parent_links` stays dormant |
| Live `ADM-5` 112 ERSS dispatch | Manual CAP 1.2 XML export (`/api/sos/:id/cap`) built; live dispatch needs govt authorization |
| `MAP-2` hosted PMTiles packs | Requires CDN/object storage hosting & bandwidth |
| `MAP-6` `exclude_polygons` routing | Free routing APIs limit/charge for dynamic polygon avoidance |
| Sideloaded `AccessibilityService` | India's Play Protect Enhanced Fraud Protection blocks sideloaded APKs declaring `BIND_ACCESSIBILITY_SERVICE`, and UPI apps pause when enabled; `play` flavor excludes both services |
| Play Store / iOS | Play Console costs \$25 one-time (still bans non-disability Accessibility); iOS needs macOS + \$99/yr Apple Developer |
| Cloudinary audio & 24-mo account purges | DB purges automated (`RetentionService.purgeAllExpired`); binary/account purges await `PUB-4` legal periods |
| `AGE-2` teen mode | Dormant | `parent_links` schema exists; stays inactive until `PUB-4` legal review |
| `PUB-1..5` launch operations | External / Pending | Terms/privacy policy, grievance officer, paid always-on hosting, GitHub backup secrets + periodic restore test (`db-backup-and-restore.md`), legal review |

## 5. V2 Delivery Progression

```mermaid
flowchart LR
    V1["V1 snapshot"] --> P01["Phases 0–1<br/>trust, mail, sessions"] --> P23["Phases 2–3<br/>guardians, ladder, watchdog"] --> P45["Phases 4–5<br/>map, routing, chat"] --> P68["Phases 6–8<br/>medical card, ops, env"] --> PUB(["PUB-1..5<br/>legal & hosting"])
    PUB -. "future research" .-> V3["V3 research items"]
```

See [`v2/README.md`](v2/README.md) and [`v3/README.md`](v3/README.md).
