# Project Status

| | |
|---|---|
| **Date** | December 2026 |
| **Version** | **V2 complete (`2.0.0`, Phases 0–8)** |
| **Next** | Public launch ops (`PUB-1..5`), deferred V2 items, and V3 research |

## 1. Summary

Version 2.0.0 (Phases 0–8) is **complete**. All core product, security, tracking, routing, chat, environmental hazard, medical card, and moderator/admin operations modules are implemented. Only explicitly deferred external/legal items remain open before wide public launch.

## 2. Module Scorecard

| # | Module | State | Key Implementation |
|--:|---|:---:|---|
| 0 | Trust fixes & migration runner | ✅ Complete | Custom `scripts/migrate.ts`, `report_confirmations` (`present`/`cleared`), `abuse_flags`, strict DTO redaction, OpenAPI docs |
| 1 | Accounts, e-mail & session hardening | ✅ Complete | Brevo SMTP/API mailer + bounce webhook (`/api/webhooks/brevo`), OTP codes, 15m JWT + 30d rotating refresh tokens in Keychain, `DELETE /api/auth/account` |
| 2 | Guardian handshake & escalation ladder | ✅ Complete | `pending → accepted → revoked` guardian invites, 3-tier `sos_escalation_state`, `alert_deliveries`, `/api/sos/:id/ack`, `/api/sos/:id/sms-status` |
| 3 | Full watchdog, check-ins & triggers | ✅ Complete | Deviation/lost-contact/overdue/check-in rules, `/api/checkins`, `/api/scheduled-walks`, `walk_with_me`, battery warnings, no-unlock triggers (`apk` flavor) |
| 4 | Map, search v2, routing & voice | ✅ Complete | OpenFreeMap vector basemap, proxied `/api/geo/search` + curated Dehradun places, `/api/route` adapter (`Stadia → ORS → OSRM`), safest route, TTS/haptic guidance |
| 5 | Chat (`CHT-1..4`) | ✅ Complete | Walk/SOS threads, accepted-contact DMs, voice notes & images, client-side duress codeword |
| 6 | Medical card, consent & i18n | ✅ Complete | AES-256-GCM `medical_cards` (`/api/medical-card`), `staff_audit_log`, 18+ & unbundled consents, EN/HI locales, vibration patterns |
| 7 | Admin & moderator ops | ✅ Complete | `'user' | 'moderator' | 'admin'` split, abuse-flag queue, SOS timeline/assign/notes/callback/false-alarm, non-certified evidence packet (JSON/PDF), analytics CSV |
| 8 | Environmental hazards & release polish | ✅ Complete | `/api/weather` (Open-Meteo), `/api/internal/quake-check` (USGS), BIS seismic-zone weighting, `/api/safe-places/nearby`, `/api/place-audits`, `/api/app/version`, `apk`/`play` flavors, R8/ProGuard enabled |

## 3. Quality Figures

| Measure | Value |
|---|---|
| Automated tests | 30+ suites, 251+ tests passing (prior to the final completion sprint) |
| Historical field baseline | 143 V1 field cases in 18 areas |
| API surface | ~132+ REST endpoints documented in `apps/backend/src/docs/openapi.yaml` |
| Database schema | 32 PostgreSQL + PostGIS tables (after `009_v2_completion.sql`) |
| Hazard categories | 11 categories (including `damaged_bridge`) |
| Android SDK & version | `compileSdk 37` / `targetSdk 36`, version `2.0.0`, flavors `apk` & `play` |
| CI & supply chain | GitHub Actions (shared-types, backend without `--passWithNoTests`, frontend, mobile, gitleaks, informational `npm audit`), Dependabot |

## 4. Deferred / External Items

| Item | Status | Notes |
|---|---|---|
| `TRK-6` web tracking link | Deferred | Optional browser view for guardians without the app |
| `ADM-5` municipal CAD connector | Deferred | External 112 ERSS / CAP v1.2 integration & mTLS |
| `MAP-2` hosted PMTiles packs | Deferred | Region pack hosting & download pipeline |
| `AGE-2` teen mode | Dormant | `parent_links` schema exists; stays inactive until `PUB-4` legal review |
| `PUB-1..5` launch operations | External / Pending | Terms/privacy policy, grievance officer, paid always-on hosting, scheduled backups & restore drill, legal review |

## 5. V2 Delivery Progression

```mermaid
flowchart LR
    V1["V1 snapshot"] --> P01["Phases 0–1<br/>trust, mail, sessions"] --> P23["Phases 2–3<br/>guardians, ladder, watchdog"] --> P45["Phases 4–5<br/>map, routing, chat"] --> P68["Phases 6–8<br/>medical card, ops, env"] --> PUB(["PUB-1..5<br/>legal & hosting"])
    PUB -. "future research" .-> V3["V3 research items"]
```

See [`v2/README.md`](v2/README.md) and [`v3/README.md`](v3/README.md).
