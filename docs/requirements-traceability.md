# Requirements Traceability Matrix

| | |
|---|---|
| **Version** | V2 (`2.0.0`, Phases 0–9 complete) |
| **Purpose** | Map each requirement group to its live implementation and verification |
| **Specs** | [`v2/README.md`](v2/README.md), [`v1/srs.md`](v1/srs.md) (frozen baseline) |
| **OpenAPI** | [`apps/backend/src/docs/openapi.yaml`](../apps/backend/src/docs/openapi.yaml) |

## 1. Matrix

| Requirement group | Main implementation | Verification |
|---|---|---|
| **ACC-1..4, SEC-5, SEC-6** accounts, Brevo mail, sessions, deletion | `authRoutes.ts`, `authController.ts`, `mailService.ts` (real Safora PNG logo in all 17 templates, `staff-welcome` redacted vars, `role-updated`), `webhookRoutes.ts`, `refresh_tokens`, `otp_codes`, `email_outbox`, `010_deletion_requests_and_profile_photo.sql` (`safora/avatars` + 7-day admin-approved deletion requests), `react-native-keychain` | Backend auth, OTP, refresh-rotation, mailer & webhook tests |
| **ACC-5, TRK-9, TRK-11** guardian handshake & escalation ladder | `guardianRoutes.ts`, `guardianInviteService.ts`, `escalationService.ts`, `sosRoutes.ts`, `guardian_invites`, `alert_deliveries`, `sos_escalation_state` | Backend guardian, escalation ladder & SOS guard tests |
| **SEC-2, SEC-3, MAP-9c..e** report privacy, confirmations, trust | `reportRoutes.ts`, `reportController.ts`, `reportRepository.ts`, `report_confirmations`, 11 categories incl. `damaged_bridge` | `safetyDecay`, confirmation uniqueness & DTO redaction tests |
| **TRK-1..5, TRK-10, TRK-12..13** Safe Walk, watchdog, check-ins, battery | `journeyRoutes.ts`, `watchdogService.ts`, `checkinRoutes.ts`, `scheduledWalkRoutes.ts`, simplified `SafeWalkScreen` (SOS / Hold to Complete / Cancel), `SafeWalkService.kt` (Fused Location Provider w/ `LocationManager` fallback + adaptive 4s/20s heartbeat sampling) | `journeyOwnership`, watchdog & check-in tests |
| **TRK-8, TRG-1..6, SEC-7** no-unlock triggers, per-user duress PIN & backup | `SafeWalkService.kt`, `apk`/`play` Gradle flavors (`SEND_SMS`/`SmsSentReceiver` removed; `VolumePanicAccessibilityService` only), `011_encrypted_safety_codes.sql` (`GET/PUT /api/users/me/safety-codes`, `AES-256-GCM`, `MEDICAL_CARD_ENC_KEY`, Keychain sync + eye reveal toggle), `CalculatorDecoyModal`, `FakeCallModal` | Mobile component & trigger tests; device matrix checklist |
| **MAP-1, MAP-3..8** Esri basemap, search v2, routing, voice, safe places | `geoRoutes.ts`, `routeRoutes.ts`, `routingService.ts`, `environmentRoutes.ts`, `dehradunPlaces.json`, `OpenMapView` (key-free Esri `World_Street_Map`; dark CSS inversion for Dark Canvas, full color for Street Map) | Backend geo/routing & mobile map/navigation tests |
| **CHT-1..4** staged chat & duress codeword | 5th bottom tab `Chat`, `chatRoutes.ts`, `chatService.ts`, `contacts`, `threads`, `messages`, Socket.IO chat rooms, `011_encrypted_safety_codes.sql` | Backend chat access/quota/media & mobile chat tests |
| **MED-1, AGE-1, LOC-1, LOC-5** medical card, consents, i18n, haptics | `medicalCardRoutes.ts`, `medicalCardService.ts`, `medical_cards` (AES-256-GCM), `staff_audit_log`, `users.consents`, custom `LanguageContext.tsx` + `translations.ts` (EN/HI) | Backend encryption/audit tests; mobile modal & localization tests |
| **SEC-10, ADM-1, ADM-3, ADM-4** moderator role, abuse queue, dispatch ops | `abuseFlagRoutes.ts` (`GET /api/abuse-flags/mine`), moderator PII masking, admin-only `POST /api/users`, `adminOpsRoutes.ts`, `sos_events`, `staff_audit_log`, `apps/frontend/src/pages/*` (live evidence audio auto-play disabled + `AudioPlayer` fixes) | Backend role/RBAC/evidence-packet & frontend CAD component tests |
| **WX-1..3, LOC-2..4, ENG-7** weather, quakes, Sachet, advisories, audits, version gate | `environmentRoutes.ts`, `weatherService.ts`, animated `WeatherGreetingCard` (Open-Meteo fallback), `internalRoutes.ts` (`POST /api/internal/sachet-check` NDMA Sachet RSS poller), `place_audits`, `safe_stops`, `adminOpsRoutes.ts` (`/api/app/version`) | Backend weather/quake/retention tests |
| **ENG-1, ENG-4, ENG-5, ENG-8** migrations, CI, observability, backups | `scripts/migrate.ts` (`001`–`014`, 34 app tables / +3 PostGIS built-ins), `.github/workflows/ci.yml`, `.github/workflows/db-backup.yml` (weekly AES-256 Postgres 18 `pg_dump`), `crashReportingService.ts` (Firebase Crashlytics), `config/sentry.ts` (`@sentry/node`, DSN-gated), `render.yaml` | CI pipeline + gitleaks + informational `npm audit` + backup archive verification |
| **TRK-6, PUB-5, PUB-3, ADM-5** *(Phase 9)* tracking links, support, queues, manual CAP export | `tracking_links` (`013`), `TrackWalkPage`, `support_reports`, `abuse_flags` & global block list queues, `GET /api/sos/:id/cap` | `phase9SupportTrackingAndCap.test.ts` |

## 2. Test Coverage Summary

| Metric | Value |
|---|---|
| Automated test suites | 37 suites across backend (23), admin console (3), and mobile (11) |
| Automated tests | 320 passing (backend 240, frontend 15, mobile 65) |
| Historical manual field checklist | 143 V1 cases in [`v1_manual_testing_checklist.md`](v1_manual_testing_checklist.md) |
| V2 device & scenario test plan | [`v2/testing-and-beta.md`](v2/testing-and-beta.md) |

## 3. Deferred / External Items

| ID | Status | Notes |
|---|---|---|
| `TRK-6` | Implemented (Phase 9) | Guardian web live-tracking links (`tracking_links`, `TrackWalkPage`) |
| `ADM-5` | Partial (Phase 9) | Manual OASIS CAP 1.2 XML export (`/api/sos/:id/cap`) built; live 112 ERSS webhook requires govt authorization |
| `PUB-3` | Code implemented / Ops external | Moderation queues & block lists implemented in code; human staffing & SLAs external |
| `MAP-2` | Deferred | Hosted PMTiles offline region packs |
| `AGE-2` | Dormant | `parent_links` table migrated; inactive until `PUB-4` legal review |
| `PUB-1..5` | External / Pending | Terms/privacy policy, grievance officer, paid hosting, backup secrets/restore test (`v2/db-backup-and-restore.md`), legal review |
