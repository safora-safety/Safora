# Developer Setup Guide

This guide takes a new developer from a clean machine to a running backend, admin console, and Android app (`2.0.0`, V2 Phases 0–8).

## 1. Prerequisites

| Tool | Version | Notes |
|---|---|---|
| Node.js | 22.11 or later | `node --version` |
| npm | Bundled with Node | Workspace monorepo (`apps/*`, `packages/*`) |
| PostgreSQL | 15+ with **PostGIS** | A Neon project works out of the box |
| Android SDK | `compileSdk 37` / `targetSdk 36` | Install through Android Studio |
| Android NDK | `27.1.12297006` | Required by React Native 0.87 |
| JDK | OpenJDK 17 | `java -version` |
| Android device or emulator | Android 10+ | Physical device recommended for GPS, audio, triggers, and battery tests |

## 2. Install Dependencies

```bash
git clone https://github.com/AmanSinghKunwar/Safora.git
cd Safora
npm install
```

Husky installs Git hooks during `npm install`.

## 3. Configure the Environment

Each app provides a `.env.example` template. Never commit `.env` files, service accounts, or signing keys.

### 3.1 Backend (`apps/backend/.env`)

Copy `apps/backend/.env.example` to `apps/backend/.env`. Key variables:

| Variable | Purpose |
|---|---|
| `DATABASE_URL` / `DATABASE_URL_DIRECT` | Pooled and direct PostgreSQL/PostGIS connection strings |
| `JWT_SECRET` | Signing key for access tokens (32+ chars) |
| `JWT_EXPIRES_IN` | Access token lifetime (default `15m`) |
| `REFRESH_TOKEN_DAYS` | Rotating refresh token lifetime (default `30`) |
| `BREVO_SMTP_USER`, `BREVO_SMTP_PASS` | Primary transactional e-mail via Brevo SMTP |
| `BREVO_API_KEY` | HTTPS API backup (`api.brevo.com/v3/smtp/email`) |
| `SENDER_EMAIL` | Verified sender address (`EMAIL_FROM` supported as fallback) |
| `OTP_HMAC_SECRET` | HMAC-SHA-256 secret for hashing OTP codes (64 hex chars) |
| `BREVO_WEBHOOK_SECRET` | Shared secret for `POST /api/webhooks/brevo` bounce/spam webhook |
| `MEDICAL_CARD_ENC_KEY` | 32-byte key (64 hex chars or base64) for AES-256-GCM `medical_cards`, `duress_pin_enc`, and `duress_codeword_enc` (`011_encrypted_safety_codes.sql`) |
| `MEDICAL_CARD_ENC_KEY_V2` | Optional rotated key for keyring-based re-encryption |
| `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` | Hazard photos, SOS audio, chat media, and profile avatars (`safora/avatars`) |
| `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY` | Firebase Admin push notifications |
| `GOOGLE_CLIENT_IDS` | Comma-separated Google OAuth client IDs |
| `MAPTILER_API_KEY` | Server-side geocoding fallback **only** (never in APK) |
| `STADIA_API_KEY`, `ORS_API_KEY` | Optional routing providers (falls back to free FOSSGIS OSRM) |
| `INTERNAL_TICK_SECRET` | Authenticates `POST /api/internal/{tick,quake-check,sachet-check,retention}` |
| `CORRIDOR_THRESHOLD_METERS` | Safe Walk corridor default in metres (20–1000, default `150`) |
| `RETENTION_DAYS` / `RETENTION_DRY_RUN` | Purge threshold (defaults to `30` in `retentionService.ts` / `.env.example`; `90` in Render blueprint config) and dry-run toggle (defaults to `true` unless set to `false` or overridden in request body) |
| `USGS_RADIUS_KM` / `USGS_MIN_MAG` | Earthquake poller filters (`200` km, `3.5` magnitude) |
| `APP_LATEST_VERSION`, `APP_MIN_SUPPORTED_VERSION`, `APP_CRITICAL_UPDATE`, `APP_RELEASES_URL` | Public version gate served at `GET /api/app/version` |

### 3.2 Admin console (`apps/frontend/.env`)

Copy `apps/frontend/.env.example` to `apps/frontend/.env` and set `VITE_API_URL` and `VITE_SOCKET_URL`.

### 3.3 Mobile (`apps/mobile/.env`)

Copy `apps/mobile/.env.example` to `apps/mobile/.env` and set `API_BASE_URL` (`http://10.0.2.2:5000/api` for Android emulator or your LAN URL for a physical device). Place `google-services.json` in `apps/mobile/android/app/` for FCM and Google Sign-In.

## 4. Database Migrations

Ensure PostGIS is enabled (`CREATE EXTENSION IF NOT EXISTS postgis;`), then run the custom idempotent migration runner:

```bash
npm run migrate --workspace=apps/backend
```

`apps/backend/scripts/migrate.ts` tracks applied files in `schema_migrations` (11 SQL migrations: `001_report_confirmations_and_abuse_flags.sql` through `011_encrypted_safety_codes.sql`, yielding 32 app/migration tables; 35 total in Neon incl. 3 PostGIS built-ins). Optionally seed an admin account with `npm run seed:admin --workspace=apps/backend`.

## 5. Run Locally

```bash
# Terminal 1 – backend (http://localhost:5000/api, Swagger UI: /api/docs)
cd apps/backend && npm run dev

# Terminal 2 – admin console (http://localhost:5173)
cd apps/frontend && npm run dev

# Terminal 3 – Metro bundler
cd apps/mobile && npm start -- --reset-cache

# Terminal 4 – install and launch on Android
cd apps/mobile && npm run android
```

## 6. Test

```bash
npm test                  # 35 suites, 300 tests (backend 21/220, frontend 3/15, mobile 11/65)
npm run test --workspace=apps/backend
npm run test --workspace=@safora/frontend
npm run test --workspace=mobile
```

CI (`.github/workflows/ci.yml`) builds `@safora/shared-types`, backend (no `--passWithNoTests`), frontend, mobile typecheck/tests, runs gitleaks, and emits an informational `npm audit --omit=dev --audit-level=high` report.

## 7. Android Flavors, Signing & Release Builds

Safora uses two Gradle product flavors under `distribution`:
- **`apk`** (`assembleApkRelease`): standalone signed APK with opt-in `VolumePanicAccessibilityService` volume trigger (`SEND_SMS` and `SmsSentReceiver` intentionally removed).
- **`play`** (`bundlePlayRelease`): Google Play compliant AAB without `VolumePanicAccessibilityService` or `SEND_SMS`.

Configure release signing via Gradle properties or environment variables (keep the keystore **outside** the repo):
- `SAFORA_UPLOAD_STORE_FILE` (or `MYAPP_UPLOAD_STORE_FILE`)
- `SAFORA_UPLOAD_STORE_PASSWORD` (or `MYAPP_UPLOAD_STORE_PASSWORD`)
- `SAFORA_UPLOAD_KEY_ALIAS` (or `MYAPP_UPLOAD_KEY_ALIAS`)
- `SAFORA_UPLOAD_KEY_PASSWORD` (or `MYAPP_UPLOAD_KEY_PASSWORD`)

For local testing without a production keystore, pass `-PALLOW_DEBUG_SIGNING=true`.

```bash
cd apps/mobile/android
./gradlew assembleApkRelease      # apps/mobile/android/app/build/outputs/apk/apk/release/
./gradlew bundlePlayRelease       # apps/mobile/android/app/build/outputs/bundle/playRelease/
```

On Windows, use `.\gradlew.bat`.

## 8. Secrets Rotation & Background Jobs

### Scheduled background jobs (external pinger / cron)
All internal routes require header `X-Internal-Secret: <INTERNAL_TICK_SECRET>` (constant-time verified):

| Endpoint | Cadence | Purpose |
|---|---|---|
| `POST /api/internal/tick` | Every **60 s** | Keeps free-tier instance warm and executes watchdog scan (deviation, lost contact, overdue, check-in miss, escalation ladder) |
| `POST /api/internal/quake-check` | Every **10 min** | Polls USGS earthquake feed (`USGS_RADIUS_KM`, `USGS_MIN_MAG`) and inserts expiring advisories |
| `POST /api/internal/sachet-check` | Periodic | Polls NDMA Sachet RSS feed for official disaster/weather advisories (protected by `X-Internal-Secret`) |
| `POST /api/internal/retention` | **Daily** | Purges expired breadcrumbs and chat messages (`RETENTION_DAYS` defaults to `30` in `retentionService.ts` / `.env.example`, `90` in Render blueprint config; `RETENTION_DRY_RUN` defaults to `true` unless set to `false` or overridden in request body) |

### Brevo bounce/spam webhook
Configure Brevo to call `POST /api/webhooks/brevo` with header `X-Brevo-Secret: <BREVO_WEBHOOK_SECRET>` (or `X-Webhook-Secret`). Returns `503` if unset. Permanent bounce/complaint events mark `users.email_bounced_at` so future transactional mail is skipped.

### Rotating secrets safely
1. **`JWT_SECRET`:** rotate in Render env; existing short-lived 15-minute access tokens expire automatically, and bumping `users.token_version` revokes all active sessions immediately.
2. **`MEDICAL_CARD_ENC_KEY`:** add the new key as `MEDICAL_CARD_ENC_KEY_V2`, re-encrypt `medical_cards` as well as `duress_pin_enc`/`duress_codeword_enc` (`011_encrypted_safety_codes.sql`) with the new `key_version`, then promote it and remove the old key.
3. **`OTP_HMAC_SECRET` / `INTERNAL_TICK_SECRET` / `BREVO_WEBHOOK_SECRET`:** update in Render and in the external cron/webhook caller together; OTPs expire within 10 minutes.
4. **Third-party keys (`BREVO_*`, `CLOUDINARY_*`, `FIREBASE_*`, `STADIA_API_KEY`, `ORS_API_KEY`, `MAPTILER_API_KEY`):** regenerate in the provider dashboard, update Render, and revoke the previous key.

## 9. Deployment

`render.yaml` defines the `safora-backend` web service and `safora-admin` static site with all V2 env vars (`sync: false` for secrets). After deploying:
1. Run `npm run migrate --workspace=apps/backend` against `DATABASE_URL_DIRECT`.
2. Verify `/api/health`, `/api/docs`, and (as `'admin'`) `/api/diagnostics`.
3. Configure the four internal cron jobs and the Brevo webhook above.

## 10. Troubleshooting

| Symptom | Likely cause and fix |
|---|---|
| Metro cannot resolve `@safora/shared-types` | Start Metro with `--reset-cache` and check `packages/shared-types` is built |
| Mobile cannot reach backend | Set `API_BASE_URL` in `apps/mobile/.env` to your LAN IP (device) or `10.0.2.2` (emulator) |
| Missing tables or PostGIS functions | Enable `postgis` and run `npm run migrate --workspace=apps/backend` |
| Brevo webhook returns `503` | Set `BREVO_WEBHOOK_SECRET` on the backend |
| Release Gradle build fails on signing | Set `SAFORA_UPLOAD_STORE_*` env/Gradle properties or pass `-PALLOW_DEBUG_SIGNING=true` locally |
| First request after idle is slow | Free-tier Render/Neon instance was asleep; ensure the 60 s `/api/internal/tick` cron is active |
