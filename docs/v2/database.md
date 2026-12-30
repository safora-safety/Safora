# Database Schema – V2 Additions

> **Status: Implemented (V2 Phases 0–9; 34 unique app/migration tables, 37 total in Neon incl. 3 PostGIS built-ins: `geography_columns`, `geometry_columns`, `spatial_ref_sys`).** Full SQL lives in `apps/backend/migrations/001_report_confirmations_and_abuse_flags.sql` through `014_notification_journey_id.sql`, applied by the custom idempotent runner `apps/backend/scripts/migrate.ts` (`npm run migrate --workspace=apps/backend`).

## 1. New Tables by Feature

| Table | Purpose | Specification |
|---|---|---|
| `refresh_tokens` | Rotating session refresh tokens | [`accounts-email-local.md`](./accounts-email-local.md) §3 (SEC-5) |
| `otp_codes` | E-mail verification and password-reset codes | §1 |
| `email_outbox` | Queued transactional e-mail | §1 |
| `guardian_invites` | Guardian handshake tokens | [`safety-and-tracking.md`](./safety-and-tracking.md) §1 |
| `guardian_blocks` | Blocked guardian relationships (`POST /api/guardian/links/:id/block`) | §1 |
| `alert_deliveries` | Per-channel SOS delivery tracking | §2 |
| `sos_escalation_state` | Which tier of the escalation ladder an SOS is on | §2 (TRK-11) |
| `checkins` | Safety Check timers | §6 |
| `battery_warnings` | One row per battery-threshold crossing during a walk | §6b (TRK-10) |
| `scheduled_walks` | Recurring Safe Walk reminders (driven by local notifications) | §6d (TRK-13) |
| `contacts`, `threads`, `messages` | Chat | §10 |
| `medical_cards` | Encrypted emergency medical information: `medical_cards(user_id PK, payload_enc, iv, tag, key_version, updated_at)` | `accounts-email-local.md` §9 |
| `abuse_flags` | Moderator-flagged accounts for admin review | §8 (SEC-10) |
| `parent_links` | Dormant consent authority for teen accounts (inactive until `PUB-4` legal review) | §4 (AGE-2) |
| `report_confirmations` | Unique "still there" and "cleared" votes | §2 (SEC-3), [`map-routing-search.md`](./map-routing-search.md) §9 |
| `advisories` | Sachet and manual disaster advisories | `accounts-email-local.md` §6.2 |
| `safe_places`, `safe_stops` | Police, hospital and pharmacy overlay; verified local spots | `map-routing-search.md` §7 |
| `place_audits` | SafetiPin-style safety ratings | `accounts-email-local.md` §6.3 |
| `weather_cache` | Short-lived cache of Open-Meteo responses | [`environmental-hazards.md`](./environmental-hazards.md) §2 (WX-1) |
| `sos_events` | Admin dispatch audit trail | `accounts-email-local.md` §7 (ADM-1) |
| `staff_audit_log` | Staff views of sensitive records | §7, §9 |
| `support_reports` (`013`) | In-app "Report a Problem" / feedback queue (`PUB-5`) with status & `admin_note` replies | `accounts-email-local.md` §7 |
| `tracking_links` (`013`) | Revocable, short-lived guardian web live-tracking links (`TRK-6`, SHA-256 `token_hash`, 5s HTTP polling) | `safety-and-tracking.md` §5 |
| `schema_migrations` | Applied migration tracking table managed by `migrate.ts` | ENG-1 |

`organizations` (campus scoping) is dropped from the plan.

## 2. Column Additions to Existing Tables

| Table | New columns | Specification |
|---|---|---|
| `users` | `email_verified_at`, `email_bounced_at`, `token_version`, `language`, `trust_score`, `age_confirmed_18_plus`, `age_confirmed_at`, `consents` | `accounts-email-local.md` §1, §4; `map-routing-search.md` §9 (MAP-9c) |
| `users` (`010`) | `avatar_url`, `avatar_public_id`, `deletion_requested_at`, `deletion_scheduled_for`, `deletion_reason`, `deletion_status` | Profile avatar and 7-day admin-reviewed account deletion |
| `users` (`011`) | `duress_pin_enc`, `duress_codeword_enc` (AES-256-GCM using `MEDICAL_CARD_ENC_KEY`) | Encrypted safety codes (`GET, PUT /api/users/me/safety-codes`) |
| `trusted_contacts` | `status` (`pending`, `accepted`, `declined`, `revoked`), `guardian_user_id`, `accepted_at`, `revoked_at`, `language`, `priority_tier` | `safety-and-tracking.md` §1, §2 |
| `journeys` (`012`) | `mode` (`walk`, `bicycle`, `bike`, `scooter`, `car`), `escalation_reason`, `type` (`safe_walk` or `walk_with_me`); `last_location`, `last_seen_at`, `deviated_at` and `escalated_at` already exist from V1 | §3, §4, §6c |
| `notifications` (`014`) | `journey_id` (`REFERENCES journeys(id) ON DELETE SET NULL`, partial index `idx_notifications_journey_id`) for Safe Walk / watchdog deep-linking | §4 |
| `reports` | `show_reporter_name`, `duplicate_of` | `accounts-email-local.md` §2; `map-routing-search.md` §9 (MAP-9d) |

Category-specific decay is handled in application code and needs no schema change.

## 3. Relationships (V2 additions only)

```mermaid
erDiagram
    users ||--o{ refresh_tokens : "sessions"
    users ||--o{ otp_codes : "codes"
    users ||--o| medical_cards : "has"
    users ||--o{ contacts : "requests"
    users ||--o{ checkins : "sets"
    users ||--o{ scheduled_walks : "plans"
    users ||--o{ abuse_flags : "flagged"
    users ||--o| parent_links : "teen account"
    users ||--o{ guardian_blocks : "blocks"
    trusted_contacts ||--o| guardian_invites : "invited via"
    journeys ||--o{ checkins : "may include"
    journeys ||--o{ battery_warnings : "records"
    journeys ||--o{ tracking_links : "shared via"
    journeys ||--o{ notifications : "linked to"
    users ||--o{ support_reports : "submits"
    contacts ||--o{ threads : "opens"
    threads ||--o{ messages : "contains"
    reports ||--o{ report_confirmations : "confirmed by"
    reports ||--o| reports : "duplicate_of"
    sos_alerts ||--o{ alert_deliveries : "delivered via"
    sos_alerts ||--o| sos_escalation_state : "ladder state"
    sos_alerts ||--o{ sos_events : "audit trail"
```

## 4. Retention

See [`security-privacy-compliance.md`](./security-privacy-compliance.md) §2 for the full table. In short: breadcrumbs 30 days, SOS audio 30 days, chat messages 30 days after the last activity, OTP codes purged 24 hours after use or expiry, and tracking links purged 7 days after expiry (or revocation). A scheduled purge job (ENG-1) is required once these tables exist. **Do not ship the tables without it.**

## 5. Migration Runner

Migrations are applied via the **custom idempotent runner** `apps/backend/scripts/migrate.ts` (`npm run migrate --workspace=apps/backend`), which tracks applied SQL files in `schema_migrations` (`001_report_confirmations_and_abuse_flags.sql` through `014_notification_journey_id.sql`). Always apply additive migrations before deploying backend code that depends on them.
