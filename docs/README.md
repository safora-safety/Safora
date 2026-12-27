# Safora Documentation

This directory contains the technical documentation of Safora. It is organised by version: **V1** is the frozen historical baseline, **V2** (`2.0.0`, Phases 0–8) is **complete and implemented**, and **V3** collects research notes on future scope.

## Where to Start

| If you want to … | Read |
|---|---|
| Understand the live system (V2) | [`v2/README.md`](v2/README.md) and [`project-status.md`](project-status.md) |
| Run or build the project | [`setup.md`](setup.md) |
| Call the API | Interactive Swagger UI at `/api/docs` (`apps/backend/src/docs/openapi.yaml`) and [`v2/api.md`](v2/api.md) |
| Inspect database schema | [`v2/database.md`](v2/database.md) and `apps/backend/migrations/` |
| Review security, privacy & deferred items | [`v2/security-privacy-compliance.md`](v2/security-privacy-compliance.md) |
| Check testing & beta plan | [`v2/testing-and-beta.md`](v2/testing-and-beta.md) and [`requirements-traceability.md`](requirements-traceability.md) |
| Review historical V1 snapshot | [`v1/README.md`](v1/README.md) (frozen baseline) |
| See future research | [`v3/README.md`](v3/README.md) |
| Look up a term | [`glossary.md`](glossary.md) |

## Contents

```text
docs/
├── README.md                              this index
├── setup.md                               developer setup guide
├── project-status.md                      scorecard and housekeeping
├── changelog.md                           release notes
├── engineering-standards.md               layering, coding, testing, git and release rules
├── requirements-traceability.md           requirement -> code -> test matrix
├── glossary.md                            terms
├── v1_manual_testing_checklist.md         the 143-case field checklist (all passed)
├── v2_manual_testing_checklist.md         V2 manual testing checklist
├── viva-guide.md                          viva preparation guide
├── SAFORA_Synopsis_Formatted.pdf          the approved synopsis
├── report/                                final report PDF/LaTeX, presentation PPTX, images/
├── research/                              literature review, paper guide, reviews, IEEE docx
├── study-guide/                           primer guides (PostGIS, Socket.IO, auth, Android, DFDs, score)
├── v1/                                    frozen historical V1 baseline
│   ├── README.md                          summary, index, scope, limitations
│   ├── srs.md · use-cases.md              requirements and use cases
│   ├── architecture.md                    context, data-flow diagrams, flows, deployment
│   ├── sequence-diagrams.md · state-machines.md
│   ├── api.md · database.md · data-dictionary.md
│   ├── safety-algorithms.md               score, clustering, corridor, watchdog
│   ├── dual-pipe-audio-streaming.md       live audio, master archive, rescue
│   ├── mobile-app-features.md · admin-panel.md
│   ├── roles-and-permissions.md · security-and-privacy.md
│   ├── tech-stack.md · setup.md · operations-runbook.md · performance-testing.md
│   ├── testing-and-submission.md · tasks.md
│   └── safora-v1-features-industry-research.md   comparison with existing platforms
├── v2/                                    implemented V2 specifications (Phases 0–8)
│   ├── README.md · roadmap.md · architecture-decisions.md · migration-plan.md
│   ├── api.md · database.md
│   ├── safety-and-tracking.md · map-routing-search.md · environmental-hazards.md
│   ├── accounts-email-local.md · security-privacy-compliance.md
│   └── testing-and-beta.md · references.md
├── v3/                                    research notes
│   ├── README.md
│   ├── 01-ai-safe-route-recommendation.md · 02-offline-emergency-messaging.md
│   ├── 03-ai-hazard-image-detection.md · 04-research-and-evaluation-framework.md
│   └── 05-references.md · 06-voice-activated-sos.md
```

## Documentation Conventions

- **Diagrams** are written in [Mermaid](https://mermaid.js.org/) and render directly on GitHub. Data flow diagrams use rectangles for external entities, rounded boxes for processes and cylinders for data stores.
- **Work item identifiers** (for example `SYN-1`, `TRK-4`, `MAP-6`) are stable across documents and commit messages.
- **Status tags** in V2 and V3: [VERIFIED] · [DOCS-ONLY] · [NEEDS-TEST] · [PLANNED].
- **Single source of truth.** Formulas and constants in `v1/safety-algorithms.md` are taken from the code. Change them in the same commit as the code.

## Current Constants at a Glance

| Item | Value | Where defined |
|---|---|---|
| Safety score range and bands | 0–100; safe ≥ 80, moderate 50–79, high < 50 | `reportService.ts` |
| Recency decay | Per-category half-lives (`6 h` traffic, `12 h` waterlogging, `48 h` wildlife, `72 h` harassment, `168 h` road_hazard/other/default, `336 h` lighting, static `null` for isolated_area/landslide/poor_coverage/damaged_bridge), floor 0.25 | `reportService.ts` |
| Clustering | DBSCAN ε = 0.003° (about 330 m), minpoints 2 | `reportRepository.ts` |
| Safe Walk corridor | Default 150 m (`CORRIDOR_THRESHOLD_METERS=150`); 20–1000 m configurable | `journeyService.ts` |
| Auth sessions | `JWT_EXPIRES_IN=15m`, `REFRESH_TOKEN_DAYS=30`, `token_version` revocation | `authService.ts` |
| Hazard categories | 11 (`lighting`, `road_hazard`, `waterlogging`, `isolated_area`, `traffic`, `harassment`, `landslide`, `wildlife`, `poor_coverage`, `damaged_bridge`, `other`) | `apps/backend/src/validation/schemas.ts` |
| Roles | `'user'`, `'moderator'`, `'admin'` | `auth.ts` |
| Deviation grace and watchdog | 60 s grace, 30 s in-process tick, 60 s external `/api/internal/tick` ping | `watchdogService.ts` |
| SOS audio | 30 s, 5 s slices, 16 kHz mono PCM; 8 s rescue timeout | `SafeWalkService.kt`, `audioStitcherService.ts` |
| API & schema | 131 OpenAPI paths / 146 operations; 32 app/migration tables (35 total in Neon incl. 3 PostGIS built-ins) across 11 SQL migrations (`001`–`011`, through `011_encrypted_safety_codes.sql`) | `openapi.yaml`, `migrations/` |
| Tests | 35 automated suites, 300 tests (backend 21/220, frontend 3/15, mobile 11/65); 143 V1 field cases | `docs/v2/testing-and-beta.md` |
