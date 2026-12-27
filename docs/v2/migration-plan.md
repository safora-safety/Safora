# Migration Plan – V1 to V2

| | |
|---|---|
| **Status** | **Implemented** (`001_report_confirmations_and_abuse_flags.sql` – `011_encrypted_safety_codes.sql`, 32 unique app/migration tables; 35 total in Neon incl. 3 PostGIS built-ins) |
| **Purpose** | How to move a running V1 system to V2 without breaking users, data or the safety behaviour |
| **Audience** | Whoever deploys and operates V2 |
| **Related** | [Roadmap](./roadmap.md) · [Database additions](./database.md) · [API additions](./api.md) · [Setup guide](../setup.md) |

## 1. Principles

1. **Never break an alert path.** Escalation and SOS must work at every step of the migration.
2. **Schema first, code second.** Apply additive migrations before the code that needs them.
3. **Additive then restrictive.** Add columns and tables with defaults first; tighten constraints later.
4. **One behavioural change at a time**, each behind a configuration switch where possible.
5. **Back up before every migration** (see the runbook).

## 2. Sequence

```mermaid
flowchart TD
    A["0. Preparation<br/>backup, migration tool (ENG-1), staging database"] --> B["1. Trust fixes (M1)<br/>keys, DTOs, honest copy"]
    B --> C["2. Map quick wins (M2)<br/>OpenFreeMap, search v2"]
    C --> D["3. Accounts base<br/>e-mail, verification, sessions"]
    D --> E["4. Guardian handshake<br/>status, invites, verified e-mail"]
    E --> F["5. Escalation engine<br/>full watchdog, ladder, deliveries"]
    F --> G["6. Closed beta"]
    G --> H["7. Public readiness<br/>deletion, legal, hosting"]
```

## 3. Data Migration Steps

| Step | Change | Handling of existing V1 data |
|---|---|---|
| Migration tool | Custom idempotent runner `apps/backend/scripts/migrate.ts` (`npm run migrate --workspace=apps/backend`), tracking applied files in `schema_migrations` (`001`–`011`) | Safe to re-run against existing databases |
| `users` columns | Add `email_verified_at`, `email_bounced_at`, `token_version` (default 0), `language` (default `en`), `trust_score` (default 1.0), `age_confirmed_18_plus`, `age_confirmed_at`, `consents` | Existing users keep `email_verified_at = NULL`; they verify on next login |
| Avatar & deletion (`010`) | Add `avatar_url`, `avatar_public_id`, `deletion_requested_at`, `deletion_scheduled_for`, `deletion_reason`, `deletion_status` to `users` | Supports profile photo & 7-day admin-reviewed account deletion |
| Encrypted safety codes (`011`) | Add `duress_pin_enc`, `duress_codeword_enc` to `users` (AES-256-GCM using `MEDICAL_CARD_ENC_KEY`) | Mobile Keychain auto-backfills existing local codes to server on next session |
| E-mail and codes | Create `otp_codes` and `email_outbox` | None |
| Sessions | Create `refresh_tokens`; shorten the access token | Existing 7-day tokens remain valid until they expire or `token_version` is raised. Roll out the new login first, then enforce |
| Guardians | Add `status` (`pending`/`accepted`/`revoked`), `guardian_user_id`, `accepted_at`, `revoked_at`, `language`, `priority_tier` to `trusted_contacts`; create `guardian_blocks` | Existing contacts default to `pending` unless already accepted; default `priority_tier = 1` |
| Alerts | Create `alert_deliveries`, `sos_escalation_state` | None; new alerts write to them |
| Journeys | Add `escalation_reason`, `type` (default `safe_walk`) | Existing rows default correctly |
| Reports | Create `report_confirmations`; add `show_reporter_name`, `duplicate_of` | Rebuild `confirmations_count` from the table; public attribution respects `show_reporter_name` |
| Retention | `POST /api/internal/retention` (daily cron, `X-Internal-Secret`) | Defaults to `RETENTION_DRY_RUN=true` (`RETENTION_DAYS=90` on Render) |
| Medical card | Create `medical_cards(user_id PK, payload_enc, iv, tag, key_version, updated_at)` | None |

## 4. Behavioural Changes and Their Switches

| Change | Risk | Switch or safeguard |
|---|---|---|
| Guardian acceptance required | Existing guardians stop receiving app alerts until they accept | Keep sending the SMS to pending contacts for a transition period; show the walker who is pending |
| Escalation ladder replaces simultaneous push | Secondary contacts are notified later | Configuration flag `LADDER_ENABLED`; tier defaults to 1 so behaviour is unchanged until the walker sets tiers |
| Short-lived access tokens | Users are signed out more often if refresh fails | Roll out refresh first; extend the lifetime temporarily if needed |
| New map style | Different appearance; remote style URL | Active client uses key-free Esri `World_Street_Map` (`.dark-canvas-tiles` CSS inversion in dark mode); `geoController.ts` retains OpenFreeMap defaults as config fallback |
| Public report names | Privacy expectations | Launch with anonymous default; the display-name option is opt-in |

## 5. Rollout Checklist

- [ ] Backup taken; restore tested once.
- [ ] Migration applied to staging and tested with a copy of production data.
- [ ] Automated tests green (35 suites, 300 tests: backend 21/220, frontend 3/15, mobile 11/65).
- [ ] Drills `S1`, `S2`, `W1`, `W2` pass on two phones ([testing plan](./testing-and-beta.md)).
- [ ] The scheduler still reaches `/api/internal/tick` and the watchdog escalates.
- [ ] Release APK signed and installed over the V1 build on a test phone (upgrade path) and fresh.
- [ ] Documentation and the changelog updated.

## 6. Rollback

- Schema changes are additive, so the V1 code keeps working against the V2 schema. Roll back the **code** first.
- If a migration must be reverted, restore from the backup taken before it; do not drop columns that V2 data has already filled without a copy.
- Feature switches (ladder, guardian enforcement) can be turned off without redeploying.
