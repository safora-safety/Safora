# Database Schema – V2 Additions

> **Status: Implemented (V2 Phases 0–8, 32 tables after `009_place_audits_exif_and_damaged_bridge.sql`).** Full SQL lives in `apps/backend/migrations/001_v2_phase0.sql` through `009_place_audits_exif_and_damaged_bridge.sql`, applied by the custom idempotent runner `apps/backend/scripts/migrate.ts` (`npm run migrate --workspace=apps/backend`).

## 1. New Tables by Feature

| Table | Purpose | Specification |
|---|---|---|
| `refresh_tokens` | Rotating session refresh tokens | [`accounts-email-local.md`](./accounts-email-local.md) §3 (SEC-5) |
| `otp_codes` | E-mail verification and password-reset codes | §1 |
| `email_outbox` | Queued transactional e-mail | §1 |
| `guardian_invites` | Guardian handshake tokens | [`safety-and-tracking.md`](./safety-and-tracking.md) §1 |
| `alert_deliveries` | Per-channel SOS delivery tracking | §2 |
| `sos_escalation_state` | Which tier of the escalation ladder an SOS is on | §2 (TRK-11) |
| `tracking_links` | Guardian web-view tokens (**deferred** `TRK-6`) | §5 |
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

`organizations` (campus scoping) is dropped from the plan.

## 2. Column Additions to Existing Tables

| Table | New columns | Specification |
|---|---|---|
| `users` | `email_verified_at`, `email_bounced_at`, `token_version`, `language` | `accounts-email-local.md` §1 |
| `users` | `display_name`, `trust_score` | §2; `map-routing-search.md` §9 (MAP-9c) |
| `trusted_contacts` | `status` (`pending`, `accepted`, `revoked`), `guardian_user_id`, `accepted_at`, `revoked_at`, `language`, `priority_tier` | `safety-and-tracking.md` §1, §2 |
| `journeys` | `mode`, `escalation_reason`, `type` (`safe_walk` or `walk_with_me`); `last_location`, `last_seen_at`, `deviated_at` and `escalated_at` already exist from V1 | §3, §4, §6c |
| `reports` | `reporter_display`, `duplicate_of` | `accounts-email-local.md` §2; `map-routing-search.md` §9 (MAP-9d) |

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
    trusted_contacts ||--o| guardian_invites : "invited via"
    journeys ||--o{ tracking_links : "generates"
    journeys ||--o{ checkins : "may include"
    journeys ||--o{ battery_warnings : "records"
    contacts ||--o{ threads : "opens"
    threads ||--o{ messages : "contains"
    reports ||--o{ report_confirmations : "confirmed by"
    reports ||--o| reports : "duplicate_of"
    sos_alerts ||--o{ alert_deliveries : "delivered via"
    sos_alerts ||--o| sos_escalation_state : "ladder state"
    sos_alerts ||--o{ sos_events : "audit trail"
```

## 4. Retention

See [`security-privacy-compliance.md`](./security-privacy-compliance.md) §2 for the full table. In short: breadcrumbs 30 days, SOS audio 30 days, chat messages 30 days after the last activity, OTP codes purged 24 hours after use or expiry, and tracking links purged 30 days after expiry. A scheduled purge job (ENG-1) is required once these tables exist. **Do not ship the tables without it.**

## 5. Migration Runner

Migrations are applied via the **custom idempotent runner** `apps/backend/scripts/migrate.ts` (`npm run migrate --workspace=apps/backend`), which tracks applied SQL files in `schema_migrations` (`001_report_confirmations_and_abuse_flags.sql` through `009_place_audits_exif_and_damaged_bridge.sql`). Always apply additive migrations before deploying backend code that depends on them.
