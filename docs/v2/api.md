# API Reference – V2 Additions

> **Status: Implemented (V2 Phases 0–9, version `2.0.0`).** Full request/response schemas live in [`apps/backend/src/docs/openapi.yaml`](../../apps/backend/src/docs/openapi.yaml) (served at `/api/docs`). This file is the concise endpoint index. Phase 9 added `TRK-6` (guardian web live-tracking links using 5s HTTP polling, NOT a `track:{linkId}` socket room), `PUB-5` (in-app "Report a Problem" queue + **My Reports** tab), and `ADM-5` prep (manual OASIS CAP 1.2 XML export, NOT connected to live 112 ERSS). Deferred / intentionally left out items: live 112/CAD dispatch (`ADM-5` webhook), `MAP-2` (hosted PMTiles packs), dormant `AGE-2`, and `PUB-1..4`.

## 1. Authentication and Accounts

| Method | Path | Specification |
|---|---|---|
| POST | `/api/auth/verify-email/request` | [`accounts-email-local.md`](./accounts-email-local.md) §1 |
| POST | `/api/auth/verify-email/confirm` | §1 |
| POST | `/api/auth/forgot-password` | §1 |
| POST | `/api/auth/reset-password` | §1 |
| POST | `/api/auth/refresh` | §3 (session hardening) |
| POST | `/api/auth/logout` and `/api/auth/logout-all` | §3 |
| DELETE | `/api/auth/account` | §3 (SEC-6, 7-day admin-reviewed account deletion request) |
| POST | `/api/auth/account/cancel-deletion` | §3 (SEC-6, cancel pending deletion request) |
| POST | `/api/webhooks/brevo` | §1 (bounce handling) |
| GET, PUT, DELETE | `/api/medical-card` | §9 (MED-1); `GET /api/medical-card/audit-log` (admin), `GET /api/sos/:id/medical-card` (SOS-scoped) |
| POST, GET | `/api/abuse-flags` | §8 (SEC-10; `POST` staff, `GET` admin) |
| GET | `/api/abuse-flags/mine` | §8 (SEC-10; staff — own submitted abuse flags) |
| PATCH | `/api/abuse-flags/:id` | §8 (admin only) |
| GET | `/api/users/me/visibility` | Privacy transparency (who can see me) |
| POST | `/api/users/me/safe-exit` | Anti-coercion safe exit (remove guardians & end links) |
| GET, PUT | `/api/users/me/safety-codes` | Owner-only encrypted duress PIN & codeword (`011`, AES-256-GCM via `MEDICAL_CARD_ENC_KEY`) |
| POST, DELETE | `/api/users/me/avatar` | Profile photo upload/removal (`010`, `avatar_url` / `avatar_public_id`) |
| DELETE | `/api/users/me` | Alias for 7-day admin-reviewed account deletion request (`010`) |
| POST | `/api/users/me/cancel-deletion` | Alias to cancel pending account deletion request (`010`) |

## 2. Guardians

| Method | Path | Specification |
|---|---|---|
| POST | `/api/guardian/invites/:token/accept` | [`safety-and-tracking.md`](./safety-and-tracking.md) §1 |
| GET | `/api/guardian/links` | §1 |
| DELETE | `/api/guardian/links/:id` | §1 |
| POST | `/api/guardian/links/:id/block` | §1 (block guardian link, writes to `guardian_blocks`) |
| POST | `/api/sos/contacts/:id/resend` | §1 |

## 3. Tracking, Watchdog and Check-Ins

These extend the minimal V1 versions.

| Method | Path | Specification |
|---|---|---|
| GET | `/api/journeys/:id/status` | §4 |
| POST | `/api/journeys/:id/extend` | Extend active Safe Walk |
| POST | `/api/journeys/:id/battery-warning` | §6b (TRK-10) |
| POST | `/api/journeys/:id/tracking-links` | §5 (`TRK-6` guardian web live-tracking link — **implemented**, 5s polling with `Cache-Control: no-store`, SHA-256 token hash) |
| GET | `/api/journeys/:id/tracking-links` | §5 (`TRK-6` list owner's links — **implemented**) |
| DELETE | `/api/tracking-links/:id` | §5 (`TRK-6` revoke link — **implemented**) |
| GET | `/api/track/:token` | §5 (`TRK-6` public, rate-limited, PII-free, identical 404 for unknown/expired/revoked — **implemented**) |
| GET | `/api/sos/:id/cap` | §12 (`ADM-5` prep: manual OASIS CAP 1.2 XML export, audit-logged; NOT connected to live 112 ERSS) |
| POST, GET, PATCH | `/api/support` (`/mine`, `/:id`) | `PUB-5` in-app "Report a Problem" queue (**implemented**; PII masked for moderators) |
| GET, POST, DELETE | `/api/checkins` | §6 (Safety Check timer) |
| POST | `/api/checkins/:id/extend` and `/:id/ok` | §6 (`/:id/ok` confirms safe for active & escalated check-ins) |
| POST | `/api/sos/:id/ack` | §2 (TRK-11 escalation ladder ack) |
| POST | `/api/sos/:id/sms-status` | §8 (retained for backward compatibility only; `SEND_SMS`/`SmsSentReceiver` removed from `apk` flavor, manual `sms:` composer remains in `HomeScreen.tsx`) |
| GET | `/api/sos/:id/deliveries` | §2 (per-channel delivery status) |
| POST | `/api/journeys/start` with `type = walk_with_me` | §6c (TRK-12) |
| CRUD | `/api/scheduled-walks` | §6d (TRK-13) |

Battery warnings (TRK-10) ride on the existing location-update payload and need no new endpoint (§6b).

## 4. Map, Search and Routing

| Method | Path | Specification |
|---|---|---|
| GET | `/api/geo/config` | Remote-configurable map style URLs (note: `geoController.ts` retains OpenFreeMap defaults while active clients use key-free Esri `World_Street_Map`) |
| GET | `/api/geo/search` and `/api/geo/reverse` | [`map-routing-search.md`](./map-routing-search.md) §3 |
| POST | `/api/route` | §4 |
| GET | `/api/safe-places/nearby` | §7 (default radius 5000 m; supplements with 30-min cached live Overpass API query when DB rows < 10; returns OSM `places` + verified `safeStops`) |
| POST, PATCH | `/api/safe-places/stops` and `/stops/:id` | §7 (admin verified safe stops) |
| POST | `/api/place-audits` | SafetiPin-style 9-factor place safety audits (`GET /api/place-audits/nearby`, `GET /api/place-audits/summary`) |

## 5. Chat (staged, CHT-1 to CHT-3)

| Interface | Specification |
|---|---|
| Socket room `chat:{threadId}` | [`safety-and-tracking.md`](./safety-and-tracking.md) §10 |
| GET | `/api/contacts` | §10 (list user's chat contacts & accepted guardians) |
| POST | `/api/contacts/:userId/request`, `/accept`, `/block` | §10 |
| GET | `/api/threads/quick-replies` | §10 (predefined quick-reply chips) |
| POST | `/api/threads/open` | §10 (open or fetch `direct` / `journey` / `sos` thread) |
| GET | `/api/threads/:id/messages` | §10 |
| POST | `/api/threads/:id/messages` | §10 |
| POST | `/api/threads/:id/media` | §10 (CHT-3 voice note / image upload with size & quota checks) |
| POST | `/api/threads/:id/read` | §10 (mark thread messages read & broadcast receipt) |
| PATCH | `/api/threads/:id/mute` | §10 (mute/unmute thread notifications) |
| DELETE | `/api/threads/messages/:messageId` | §10 (soft-delete sender's message) |
| POST | `/api/threads/messages/:messageId/report` | §10 (report message to moderators) |

## 6. Admin and Staff

| Method | Path | Specification |
|---|---|---|
| GET | `/api/users` | Staff user list (PII masked + name-only search for moderators) |
| GET | `/api/users/stats` | User statistics summary (staff) |
| POST | `/api/users` | Admin-only user/staff creation (`staff-welcome` email with redacted outbox vars) |
| PATCH | `/api/users/:id/role` | Admin-only role change (`role-updated` email) |
| PATCH | `/api/users/:id/status` | Admin-only account status update |
| GET | `/api/users/deletion-requests` | Admin queue of 7-day deletion requests (`010`) |
| POST | `/api/users/deletion-requests/:id/approve` and `/:id/reject` | Admin review of deletion requests (`010`) |
| POST | `/api/sos/:id/assign`, `/notes`, `/callback`, `/false-alarm` | [`accounts-email-local.md`](./accounts-email-local.md) §7 (ADM-1) |
| GET | `/api/sos/:id/timeline` | §7 (ADM-1 append-only timeline) |
| GET | `/api/analytics/response-times` | §7 (ADM-3; supports `?format=csv`) |
| GET | `/api/sos/:id/evidence-packet` | §7 and §12 (ADM-4; JSON default, `?format=pdf` for PDF; non-certified disclaimer) |
| GET | `/api/app/version` | Public version gate (ENG-7) |
| POST | `/api/cad/dispatch-feed` | [`safety-and-tracking.md`](./safety-and-tracking.md) §12 (ADM-5, **deferred / intentionally left out**) |

## 7. Environmental Hazards and Advisories

| Method | Path | Specification |
|---|---|---|
| GET | `/api/weather` | [`environmental-hazards.md`](./environmental-hazards.md) §2 (WX-1) |
| Internal | `/api/internal/quake-check` | §3 (WX-2) |
| Internal | `/api/internal/sachet-check` | NDMA Sachet advisory poller |
| GET | `/api/advisories` | [`accounts-email-local.md`](./accounts-email-local.md) §6.2 |
| POST | `/api/advisories` (admin, manual broadcast) | §6.2 |
| DELETE | `/api/advisories/:id` (admin, remove advisory) | §6.2 |

## 8. Internal

| Method | Path | Specification |
|---|---|---|
| POST | `/api/internal/tick` | Watchdog heartbeat tick (60 s cron, `X-Internal-Secret`) |
| POST | `/api/internal/quake-check` | USGS earthquake poller (10 min cron, `X-Internal-Secret`) |
| POST | `/api/internal/sachet-check` | NDMA Sachet advisory poller (`X-Internal-Secret`) |
| POST | `/api/internal/retention` | Breadcrumb & chat retention purge (daily cron, `X-Internal-Secret`, dry-run default) |

## 9. Socket.IO Additions

| Event | Specification |
|---|---|
| `GET /api/track/:token` (5s HTTP polling) | `safety-and-tracking.md` §5 (`TRK-6` uses HTTP polling with `Cache-Control: no-store` instead of a `track:{linkId}` Socket.IO room) |
| Room `chat:{threadId}` (chat) | §10 |
| FCM topic `advisory-uttarakhand` (not a socket room) | `accounts-email-local.md` §6.2 |
| Geohash-cell FCM topics for hazard proximity | `map-routing-search.md` §8 |

## 10. Notes for the Implementer

Unlike [`../v1/api.md`](../v1/api.md), this file stays an index. The specification files already contain full request and response bodies, validation rules and rate limits. Read the linked section before implementing; the table only says *where* something lives, not *how* it behaves.

**Implementation order matters.** Follow the phase order of the roadmap:

1. Session hardening and e-mail (ACC-1 to ACC-4, SEC-5). Everything else in the guardian handshake depends on verified e-mail.
2. The guardian handshake (ACC-5). The tracking link and chat both assume a real accept and revoke model instead of the simplified V1 behaviour.
3. Map and routing (MAP-1 to MAP-6). Independent of the above; can be built in parallel by a second contributor.
4. Everything else follows the dependency graph in [`roadmap.md`](./roadmap.md#7-critical-path).
