# Safora Documentation – Version 2 (Product)

> **Status: Implemented (V2 Phases 0–8, version `2.0.0`).** V2 builds on [`../v1/`](../v1/README.md), the frozen V1 baseline. All core V2 phases are implemented in the repository; deferred / intentionally left out items are `TRK-6` (web tracking link), `ADM-5` (112/CAD connector), `MAP-2` (hosted PMTiles packs), dormant `AGE-2` (`parent_links` awaiting legal review), and `PUB-1..5` (legal docs, grievance officer, paid hosting, backups, legal review).
>
> **Updated 22 September 2026 and October 2026:** the moderator role with an abuse-flag queue (SEC-10), an escalation ladder (TRK-11), a battery dead-man's switch (TRK-10), "walk with me" (TRK-12), scheduled walks (TRK-13), a chat duress code word (CHT-4), verified "safe stops" (MAP-7b), a reporter trust score (MAP-9c), duplicate detection (MAP-9d), a photo EXIF check (MAP-9e), vibration-pattern accessibility (LOC-5), a `parent-of` relationship (AGE-2, dormant), a forensic PDF dossier (ADM-4), weather and earthquake data (WX-1 to WX-3), encrypted safety codes (`011`), profile avatars and 7-day admin-reviewed account deletion (`010`). **Deferred / intentionally left out:** `ADM-5` (112 ERSS / CAD connector), `TRK-6`, `MAP-2`, dormant `AGE-2`, and `PUB-1..5`. **Dropped:** the `volunteer_responder` role and all institution-scoped features.

## What V2 Changes

V1 ships a deviation-only watchdog, a minimal guardian model without an accept step, no e-mail, no session hardening, no OpenFreeMap, no chat, and the existing MapTiler-based map and search. V2 replaces or extends every one of these.

```mermaid
flowchart LR
    V1["V1 (complete)<br/>deviation watchdog,<br/>simple guardians,<br/>live audio"] --> M1["M1 Trust fixes"]
    M1 --> M2["M2 Map quick wins"]
    M2 --> M3["M3 Server-side escalation<br/>and guardian handshake"]
    M3 --> CB(["Closed beta"])
    CB --> M4["M4 Accounts for the public"]
    M4 --> PB(["Public beta"])
    PB --> M5["M5 Routing and voice"]
    M5 --> M6["M6 No-unlock triggers"]
    M6 --> PV1(["Public v1"])
    PV1 --> M7["M7 Chat"]
    M7 --> M8["M8 Local fit and readiness"]
```

## Document Index

| Document | Contents |
|---|---|
| [`roadmap.md`](./roadmap.md) | Work items, capacity, milestones and gates, cut list, risks, open questions |
| [`architecture-decisions.md`](./architecture-decisions.md) | ADR-001 to ADR-018: every major technical decision and its reasoning |
| [`migration-plan.md`](./migration-plan.md) | How to move a running V1 system to V2 safely: data steps, switches, rollout and rollback |
| [`api.md`](./api.md) | Index of the endpoints and events introduced in V2 |
| [`database.md`](./database.md) | Index of the tables and columns introduced in V2, with a relationship diagram |
| [`safety-and-tracking.md`](./safety-and-tracking.md) | Guardians, alert fan-out, full watchdog, check-in timer, tracking link, on-device SMS, no-unlock triggers, staged chat, forensic PDF and CAD connector |
| [`map-routing-search.md`](./map-routing-search.md) | OpenFreeMap basemap, offline packs, search v2, per-mode routing, voice guidance, safest route, safe places, hazard alerts, trust score, duplicate detection |
| [`environmental-hazards.md`](./environmental-hazards.md) | Weather overlay (Open-Meteo), earthquake advisories (USGS), static seismic-zone weighting |
| [`accounts-email-local.md`](./accounts-email-local.md) | Brevo e-mail, session hardening, account deletion, age policy, Hindi, Uttarakhand content, admin operations, medical card, moderator role |
| [`security-privacy-compliance.md`](./security-privacy-compliance.md) | Threat model, data inventory, DPDP mapping (including children's data), anti-coercion rules, public-launch checklist |
| [`testing-and-beta.md`](./testing-and-beta.md) | Device matrix, scenario tests, CI gates, closed beta plan |
| [`references.md`](./references.md) | Every external source, `[R1]` to `[R72]`, and what is still to verify |

## Current Implementation Notes

- **Migrations:** custom idempotent runner (`apps/backend/scripts/migrate.ts`), 11 SQL files (`001_report_confirmations_and_abuse_flags.sql` through `011_encrypted_safety_codes.sql`); 32 unique app/migration tables (35 total in Neon including 3 PostGIS built-ins: `geography_columns`, `geometry_columns`, `spatial_ref_sys`).
- **API contract:** live OpenAPI 3.0.3 spec in [`apps/backend/src/docs/openapi.yaml`](../../apps/backend/src/docs/openapi.yaml) (131 paths / 146 operations).
- **Roles:** `'user' | 'moderator' | 'admin'`.
- **Hazard categories:** 11 categories including `damaged_bridge`.
- **Map basemaps:** active client default/street basemap is key-free Esri `World_Street_Map` (`.dark-canvas-tiles` CSS inversion in dark mode, full color in light/street mode); no CARTO URLs in `src`. (`geoController.ts` still retains OpenFreeMap defaults and `OpenMapView.tsx` retains unused MapLibre fallback code.)
- **Mobile navigation & weather:** 5th bottom tab `Chat` (`ChatScreen.tsx`); `SafeWalkScreen.tsx` has only SOS, Hold to Complete, Cancel. Home shows animated `WeatherGreetingCard` (no location/score inside card, no weather/advisory banner on `MapScreen`), with direct Open-Meteo fallback in `environmentService.ts`.
- **Admin live audio:** auto-play disabled in `SocketContext.tsx` (chunks buffered for on-demand playback); `AudioPlayer.tsx` resumes suspended `AudioContext`, falls back to `audio.seekable`, resets `isPlaying` on error, keyed by URL/id.
- **Automated tests:** 35 suites, 300 tests (backend 21/220, frontend 3/15, mobile 11/65).
- **Deferred / intentionally left out:** `TRK-6`, `ADM-5`, `MAP-2`, dormant `AGE-2`, `PUB-1..5`.

## Status Labels

✅ verified in code or review · 📄 documented only · 🔬 needs a test or check · 🗓 planned.

Sizes: **S** about 1.2 to 1.5 focused days · **M** about 4 to 5 · **L** about 9 to 12 · **XL** about 19 to 25.
