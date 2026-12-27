# Changelog

All notable changes of the delivered system. The format follows *Keep a Changelog*.

## [2.0.0] – V2 Complete (Phases 0–8)

### Added
- **Phase 0 – Trust & migrations:** custom `scripts/migrate.ts` runner (`schema_migrations`), unique `report_confirmations` (`vote: 'present' | 'cleared'`), `abuse_flags` queue, reporter trust score, duplicate detection, photo EXIF sanity warning, strict DTO redaction.
- **Phase 1 – Accounts, Brevo e-mail & sessions:** `BrevoSmtpMailer` primary + `BrevoApiMailer` HTTPS backup (real Safora PNG logo across all 16 templates, `staff-welcome` with redacted vars, `role-updated` email), `POST /api/webhooks/brevo`, `otp_codes`, `email_outbox`, `refresh_tokens` (15m JWT + 30d rotating refresh in `react-native-keychain`), `token_version` revocation, verify-email/forgot/reset endpoints, profile avatar upload/delete (`safora/avatars`) and 7-day admin-approved deletion requests (`010_deletion_requests_and_profile_photo.sql`).
- **Phase 2 – Guardian handshake & escalation ladder:** `pending → accepted → revoked` invite flow (`/api/guardian/*`, resend invite), `sos_escalation_state`, `alert_deliveries`, `/api/sos/:id/ack`, `/api/sos/:id/sms-status`, `/api/sos/:id/deliveries`.
- **Phase 3 – Watchdog, check-ins & triggers:** lost-contact, overdue, and check-in-miss watchdog rules, `/api/checkins` (incl. `POST /api/checkins/:id/ok`), `/api/scheduled-walks`, `walk_with_me` journeys, simplified `SafeWalkScreen` (SOS / Hold to Complete / Cancel), `battery_warnings`, `/api/journeys/:id/{extend,battery-warning,status}`, no-unlock triggers (notification action, Quick Settings tile, widget, shake, opt-in volume pattern via `VolumePanicAccessibilityService` in `apk` flavor).
- **Phase 4 – Map, search v2, routing & voice:** key-free Esri `World_Street_Map` basemap (dark CSS inversion for Dark Canvas, full color for Street Map) across web & mobile in Leaflet WebView, backend-proxied `/api/geo/{config,search,reverse}` with curated Dehradun places, `POST /api/route` adapter (`Stadia → ORS → FOSSGIS OSRM`), safest-route ranking, voice/haptic guidance.
- **Phase 5 – Chat (`CHT-1..4`):** 5th bottom tab `Chat`, `/api/contacts/*`, `/api/threads/*` (walk/SOS threads, accepted-contact DMs, voice/image media, mute/report/delete), client-side duress codeword with encrypted server backup (`011_encrypted_safety_codes.sql`).
- **Phase 6 – Medical card, consent & i18n:** AES-256-GCM encrypted `medical_cards` (`/api/medical-card`, `/api/sos/:id/medical-card`, audit log), encrypted server backup of duress PIN & duress codeword (`011_encrypted_safety_codes.sql`, `GET/PUT /api/users/me/safety-codes`, synced with Keychain + eye reveal toggle in Settings), `staff_audit_log`, 18+ confirmation & unbundled DPDP consents, dormant `parent_links`, custom `LanguageContext.tsx` + `translations.ts` (EN/HI, not `i18next`), vibration-only alert patterns, safe exit (`/api/users/me/safe-exit`) & visibility (`/api/users/me/visibility`).
- **Phase 7 – Admin & moderator operations:** `'user' | 'moderator' | 'admin'` role split, moderator PII masking, `GET /api/abuse-flags/mine`, admin-only `POST /api/users` (`staff-welcome` with redacted vars) + `role-updated` email, abuse-flag UI, SOS dispatch actions (`/api/sos/:id/{assign,notes,callback,false-alarm,timeline}`; live evidence audio auto-play disabled + `AudioPlayer` fixes), non-certified evidence packet (`/api/sos/:id/evidence-packet`, JSON and `?format=pdf`), response-time analytics & CSV (`/api/analytics/response-times`).
- **Phase 8 – Environmental hazards & release hardening:** `/api/weather` (Open-Meteo + rain multiplier + animated `WeatherGreetingCard` on Home with fallback), `/api/internal/quake-check` (USGS advisories), `/api/internal/sachet-check` (NDMA Sachet RSS poller, `X-Internal-Secret`), BIS seismic-zone weighting, `/api/advisories`, `/api/safe-places/nearby` + verified `safe_stops`, `/api/place-audits`, 11 hazard categories (incl. `damaged_bridge`), `/api/app/version`, `/api/internal/retention`, `apk`/`play` Android flavors (`compileSdk 37` / `targetSdk 36`), R8/ProGuard enabled, non-blocking `npm audit`, removed `--passWithNoTests` in CI.

### Changed
- Per-user duress PIN & duress codeword configured in Settings, stored in Keychain with eye reveal toggle, and backed up server-side using AES-256-GCM (`MEDICAL_CARD_ENC_KEY`, `011_encrypted_safety_codes.sql`, `GET/PUT /api/users/me/safety-codes`); removed hardcoded `9999=` default.
- `CORRIDOR_THRESHOLD_METERS` standardized to `150`, `JWT_EXPIRES_IN` to `15m`; `RETENTION_DAYS` defaults to `30` in `retentionService.ts` / `.env.example` (`90` in Render blueprint config), `RETENTION_DRY_RUN` defaults to `true` unless set to `false` or overridden in request body.
- `render.yaml` updated with all V2 runtime environment variables and secrets (`sync: false`).

### Removed
- `SEND_SMS` and `SmsSentReceiver` intentionally removed from the `apk` flavor (only `VolumePanicAccessibilityService` remains).
- `.github/dependabot.yml` removed.

### Deferred / External
- `TRK-6` web tracking link, `ADM-5` municipal CAD connector, `MAP-2` hosted PMTiles packs, `AGE-2` dormant `parent_links` (awaiting `PUB-4` legal review), and `PUB-1..5` (legal docs, grievance officer, paid always-on hosting, scheduled backups).

## [1.0.0] – 20 November 2026 (Frozen V1 Baseline)

Release build: 34,118,032 bytes, arm64-v8a. Delivered Safe Walk live tracking, deviation watchdog, dual-pipe SOS audio, Google Sign-In, camera/gallery hazard reports, heat-map clustering, admin dispatcher tools, 104 automated tests, and 143 field test cases. See [`v1/README.md`](v1/README.md) for the frozen V1 record.
