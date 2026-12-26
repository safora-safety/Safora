# Requirements Traceability Matrix

| | |
|---|---|
| **Version** | V2 (`2.0.0`, Phases 0–8 complete) |
| **Purpose** | Map each requirement group to its live implementation and verification |
| **Specs** | [`v2/README.md`](v2/README.md), [`v1/srs.md`](v1/srs.md) (frozen baseline) |
| **OpenAPI** | [`apps/backend/src/docs/openapi.yaml`](../apps/backend/src/docs/openapi.yaml) |

## 1. Matrix

| Requirement group | Main implementation | Verification |
|---|---|---|
| **ACC-1..4, SEC-5, SEC-6** accounts, Brevo mail, sessions, deletion | `authRoutes.ts`, `authController.ts`, `mailService.ts`, `webhookRoutes.ts`, `refresh_tokens`, `otp_codes`, `email_outbox`, `react-native-keychain` | Backend auth, OTP, refresh-rotation, mailer & webhook tests |
| **ACC-5, TRK-9, TRK-11** guardian handshake & escalation ladder | `guardianRoutes.ts`, `guardianInviteService.ts`, `escalationService.ts`, `sosRoutes.ts`, `guardian_invites`, `alert_deliveries`, `sos_escalation_state` | Backend guardian, escalation ladder & SOS guard tests |
| **SEC-2, SEC-3, MAP-9c..e** report privacy, confirmations, trust | `reportRoutes.ts`, `reportController.ts`, `reportRepository.ts`, `report_confirmations`, 11 categories incl. `damaged_bridge` | `safetyDecay`, confirmation uniqueness & DTO redaction tests |
| **TRK-1..5, TRK-10, TRK-12..13** Safe Walk, watchdog, check-ins, battery | `journeyRoutes.ts`, `watchdogService.ts`, `checkinRoutes.ts`, `scheduledWalkRoutes.ts`, `SafeWalkService.kt` | `journeyOwnership`, watchdog & check-in tests |
| **TRK-8, TRG-1..6, SEC-7** no-unlock triggers, SMS, per-user duress PIN | `SafeWalkService.kt`, `apk`/`play` Gradle flavors, `CalculatorDecoyModal`, `FakeCallModal` | Mobile component & trigger tests; device matrix checklist |
| **MAP-1, MAP-3..8** OpenFreeMap, search v2, routing, voice, safe places | `geoRoutes.ts`, `routeRoutes.ts`, `routingService.ts`, `environmentRoutes.ts`, `dehradunPlaces.json`, `OpenMapView` | Backend geo/routing & mobile map/navigation tests |
| **CHT-1..4** staged chat & duress codeword | `chatRoutes.ts`, `chatService.ts`, `contacts`, `threads`, `messages`, Socket.IO chat rooms | Backend chat access/quota/media & mobile chat tests |
| **MED-1, AGE-1, LOC-1, LOC-5** medical card, consents, i18n, haptics | `medicalCardRoutes.ts`, `medicalCardService.ts`, `medical_cards` (AES-256-GCM), `staff_audit_log`, `users.consents`, EN/HI locales | Backend encryption/audit tests; mobile modal & localization tests |
| **SEC-10, ADM-1, ADM-3, ADM-4** moderator role, abuse queue, dispatch ops | `abuseFlagRoutes.ts`, `adminOpsRoutes.ts`, `sos_events`, `staff_audit_log`, `apps/frontend/src/pages/*` | Backend role/RBAC/evidence-packet & frontend CAD component tests |
| **WX-1..3, LOC-2..4, ENG-7** weather, quakes, advisories, audits, version gate | `environmentRoutes.ts`, `weatherService.ts`, `internalRoutes.ts`, `place_audits`, `safe_stops`, `adminOpsRoutes.ts` (`/api/app/version`) | Backend weather/quake/retention tests |
| **ENG-1, ENG-4** migrations, CI, supply chain | `scripts/migrate.ts` (`001`..`009`, 32 tables), `.github/workflows/ci.yml`, `.github/dependabot.yml`, `render.yaml` | CI pipeline + gitleaks + informational `npm audit` |

## 2. Test Coverage Summary

| Metric | Value |
|---|---|
| Automated test suites | 30+ suites across backend, admin console, and mobile |
| Automated tests | 251+ passing (prior to the final completion sprint) |
| Historical manual field checklist | 143 V1 cases in [`v1_manual_testing_checklist.md`](v1_manual_testing_checklist.md) |
| V2 device & scenario test plan | [`v2/testing-and-beta.md`](v2/testing-and-beta.md) |

## 3. Deferred / External Items

| ID | Status | Notes |
|---|---|---|
| `TRK-6` | Deferred | Guardian web tracking link |
| `ADM-5` | Deferred | Municipal CAD / 112 ERSS CAP v1.2 connector |
| `MAP-2` | Deferred | Hosted PMTiles offline region packs |
| `AGE-2` | Dormant | `parent_links` table migrated; inactive until `PUB-4` legal review |
| `PUB-1..5` | External / Pending | Terms/privacy policy, grievance officer, paid hosting, backups, legal review |
