# Safora V2 — Field Verification Checklist (141 cases)

> **Scope:** Full Safora V2.0.0 Release Architecture (Mobile App `apk` & `play` Flavors + Guardian Mode + Web Admin Operations Portal + Backend API / Neon PostGIS + Brevo Mail + Esri/Routing)  
> **Target Devices:** Physical Android Devices (Device A: Walker, Device B: Guardian — include Android 13–16 for FGS & Restricted Settings tests) + Desktop Browser (`http://localhost:5173` / `http://localhost:3000` or production Web Admin)  
> **Backend Service:** Render Live API (`https://safora-backend.onrender.com`) or local (`http://localhost:5000`) + Neon PostgreSQL (PostGIS `v3.6+`)  
> **How to Use:**  
> - Tick `[x]` as you test and confirm each V2 feature or edge case.  
> - Record real-time observations, device quirks, or screenshots under `> ✎ **Test Notes / Comment:**`.  
> - Status: **0 / 141 verified — ready for V2 field testing.** *(Automated baseline: 35/35 suites, 300/300 tests passing — backend 21/216, frontend 3/15, mobile 11/62.)*  
> - Companion record: [v1_manual_testing_checklist.md](./v1_manual_testing_checklist.md) (143/143 V1 baseline verified).

---

## 📊 Comprehensive Testing Progress Dashboard

```
========================================================================================
SECTION                                             PROGRESS       PASSED / TOTAL  STATUS
========================================================================================
0.  Infra, Migrations (001–011), Env & Render       [          ]   0 / 8   (0.0%)  ⏳ PENDING
1.  Auth Hardening, Keychain & Refresh Rotation     [          ]   0 / 7   (0.0%)  ⏳ PENDING
2.  Brevo E-mail, OTP, Reset & Bounce Webhook       [          ]   0 / 8   (0.0%)  ⏳ PENDING
3.  Account Deletion (SEC-6), Avatar & Privacy      [          ]   0 / 8   (0.0%)  ⏳ PENDING
4.  Verified Guardian Handshake (ACC-5) & Tiers     [          ]   0 / 7   (0.0%)  ⏳ PENDING
5.  Escalation, Watchdog, Check-ins & Walks         [          ]   0 / 10  (0.0%)  ⏳ PENDING
6.  Basemap, English Search v2 & Routing            [          ]   0 / 10  (0.0%)  ⏳ PENDING
7.  Hazards (11), Decay, Trust, EXIF & Geohash      [          ]   0 / 9   (0.0%)  ⏳ PENDING
8.  Weather, Quakes, Sachet, Safe Places & Audits   [          ]   0 / 9   (0.0%)  ⏳ PENDING
9.  Android Flavors, R8/ProGuard & Signing          [          ]   0 / 7   (0.0%)  ⏳ PENDING
10. Native No-Unlock Triggers & Manual SMS          [          ]   0 / 10  (0.0%)  ⏳ PENDING
11. Encrypted Medical Card & 18+ Consents           [          ]   0 / 8   (0.0%)  ⏳ PENDING
12. Staged Chat, Media & Duress Safety Codes        [          ]   0 / 11  (0.0%)  ⏳ PENDING
13. Anti-Coercion, Hindi, Haptics & Update Check    [          ]   0 / 7   (0.0%)  ⏳ PENDING
14. Admin: SOS Dispatch Ops, PDF & Analytics        [          ]   0 / 9   (0.0%)  ⏳ PENDING
15. Admin: Safety Ops, EXIF & Email Quota           [          ]   0 / 7   (0.0%)  ⏳ PENDING
16. CI, Security Hygiene & Stress Checks            [          ]   0 / 6   (0.0%)  ⏳ PENDING
========================================================================================
OVERALL V2 TESTING COMPLETION                       [          ]   0 / 141 (0.0%)  ⏳ PENDING
========================================================================================
```

---

## 0. Infra, Migrations (001–011), Env & Render (0 / 8) ⏳

- [ ] **0.1 All 11 Descriptive SQL Migrations Applied Cleanly**  
  *Verification Steps:* Run `npm run migrate` in `apps/backend` against Neon (and verify startup logs from `npm run dev`).  
  *Expected Result:* `001_report_confirmations_and_abuse_flags.sql` through `011_encrypted_safety_codes.sql` (including `010_deletion_requests_and_profile_photo.sql`) apply idempotently with zero errors; all expected tables and columns exist (`avatar_url`, `deletion_status`, `duress_pin_enc`, `duress_codeword_enc`, `place_audits`, `medical_cards`, `sos_events`, `safe_places`, `safe_stops`).  
  > ✎ **Test Notes / Comment:**

- [ ] **0.2 Render Pooler DNS & PostGIS Connection Health**  
  *Verification Steps:* Start backend locally and on Render; inspect startup logs.  
  *Expected Result:* Connects via `DATABASE_URL` (`-pooler` IPv4 host) with PostGIS `v3.6+` active and zero `ENOTFOUND` errors.  
  > ✎ **Test Notes / Comment:**

- [ ] **0.3 `GET /api/health` Real Database Check (200 / 503)**  
  *Verification Steps:* Call `GET /api/health` while DB is reachable (and verify degraded response when DB is unreachable).  
  *Expected Result:* Returns HTTP `200` with `{"status":"ok","db":"connected",...}`; returns `503` with `{"status":"degraded","db":"unreachable"}` if DB fails.  
  > ✎ **Test Notes / Comment:**

- [ ] **0.4 Fail-Closed Production Secrets Configured on Render**  
  *Verification Steps:* Verify `JWT_SECRET`, `OTP_HMAC_SECRET` (min 16 chars), `MEDICAL_CARD_ENC_KEY` (64 hex / 32-byte base64), `INTERNAL_TICK_SECRET`, `BREVO_*`, `SENDER_EMAIL`, `CLOUDINARY_*`, `FIREBASE_*`, `MAPTILER_API_KEY` are set on Render (no test keys left before public launch).  
  *Expected Result:* Server refuses to boot in `NODE_ENV=production` if `OTP_HMAC_SECRET` or `MEDICAL_CARD_ENC_KEY` is missing or malformed.  
  > ✎ **Test Notes / Comment:**

- [ ] **0.5 Optional Routing & OAuth Env Vars**  
  *Verification Steps:* Confirm `GOOGLE_CLIENT_IDS` (if Google Sign-In enabled), `ALLOWED_ORIGINS`, and optional `STADIA_API_KEY` / `ORS_API_KEY` / `APP_*` match your deployment.  
  *Expected Result:* `/api/route` works via free FOSSGIS OSRM even when `STADIA_API_KEY`/`ORS_API_KEY` are omitted; CORS accepts your admin domain.  
  > ✎ **Test Notes / Comment:**

- [ ] **0.6 Seed `safe_places` on Neon**  
  *Verification Steps:* Run `npx tsx scripts/importSafePlaces.ts` (or `--seed-offline` if Overpass is blocked) in `apps/backend`.  
  *Expected Result:* `safe_places` table populates idempotently (`ON CONFLICT (osm_id)`) with Dehradun police stations, hospitals, clinics, and pharmacies.  
  > ✎ **Test Notes / Comment:**

- [ ] **0.7 External Cron Jobs Configured (`tick` & `quake-check`)**  
  *Verification Steps:* Enable `POST /api/internal/tick` (every 60s) and optionally `POST /api/internal/quake-check` (every 10m) with `X-Internal-Secret`; confirm unauthorized calls return `401`.  
  *Expected Result:* Both return HTTP `200`; unauthorized requests return `401`. *(Retention cron `/api/internal/retention` stays dry-run until you flip `RETENTION_DRY_RUN=false`.)*  
  > ✎ **Test Notes / Comment:**

- [ ] **0.8 Diagnostics Endpoint Shows All Services Healthy**  
  *Verification Steps:* Start server or check Admin Diagnostics page (`admin` account).  
  *Expected Result:* Database `OK`, Cloudinary `OK`, Firebase initialized with real project ID (not `'undefined'`), MapTiler `OK`, Nominatim status reported, `emailQuota` object returned.  
  > ✎ **Test Notes / Comment:**

---

## 1. Auth Hardening, Keychain & Refresh Rotation (0 / 7) ⏳

- [ ] **1.1 Access Token Expiry (`15m`) & Silent Refresh Rotation**  
  *Verification Steps:* Log in on mobile → wait past 15m (or shorten `JWT_EXPIRES_IN` locally to `30s`) → tap an authenticated endpoint (e.g., load Profile or Map).  
  *Expected Result:* Axios interceptor silently calls `POST /api/auth/refresh`, rotates the 30-day refresh token, and succeeds without logging you out.  
  > ✎ **Test Notes / Comment:**

- [ ] **1.2 Tokens Stored in Hardware Keychain (Not AsyncStorage)**  
  *Verification Steps:* Log in on mobile → inspect AsyncStorage keys (via RN debugger / tests).  
  *Expected Result:* Access and refresh tokens live in `react-native-keychain`; legacy `@safora_token` is migrated/cleared.  
  > ✎ **Test Notes / Comment:**

- [ ] **1.3 Refresh Token Reuse Detection Revokes Family**  
  *Verification Steps:* Replay an already-rotated old refresh token past the 10s grace window.  
  *Expected Result:* Server returns `401` and revokes the entire token family, forcing clean re-login.  
  > ✎ **Test Notes / Comment:**

- [ ] **1.4 Logout & "Log Out All Devices"**  
  *Verification Steps:* Sign in on Device A and Device B → on Device A tap **Log Out All Devices** (`POST /api/auth/logout-all`).  
  *Expected Result:* `token_version` increments; Device B receives `401` on next API call and disconnects from Socket.IO cleanly without alert loops.  
  > ✎ **Test Notes / Comment:**

- [ ] **1.5 Change Password Invalidates Old Sessions**  
  *Verification Steps:* Change password in Profile while logged in on Device B.  
  *Expected Result:* Device B is rejected (`401`); Device A receives a fresh token pair; `password-changed` security email arrives.  
  > ✎ **Test Notes / Comment:**

- [ ] **1.6 Suspended User Blocked Immediately**  
  *Verification Steps:* Suspend a test user from Admin `UsersPage` while logged in on mobile.  
  *Expected Result:* Next HTTP call returns `401` and Socket.IO drops the session.  
  > ✎ **Test Notes / Comment:**

- [ ] **1.7 Concurrent 401 Refresh Single-Flight Behavior**  
  *Verification Steps:* With an expired access token, open a screen that fires 3+ API calls simultaneously (e.g., `HomeScreen` or `MapScreen`).  
  *Expected Result:* Only one `/api/auth/refresh` request runs; all queued calls retry and succeed.  
  > ✎ **Test Notes / Comment:**

---

## 2. Brevo E-mail, OTP, Reset & Bounce Webhook (0 / 8) ⏳

- [ ] **2.1 Registration Sends 6-Digit Verification OTP Email**  
  *Verification Steps:* Register a new local account with a real inbox.  
  *Expected Result:* Branded Safora welcome/verification email arrives via Brevo within ~30s with a 6-digit code; `VerifyEmailScreen` opens cleanly.  
  > ✎ **Test Notes / Comment:**

- [ ] **2.2 Wrong OTP & Max-Attempts Lockout (5 Attempts)**  
  *Verification Steps:* Enter wrong 6-digit codes 5 times on `VerifyEmailScreen`.  
  *Expected Result:* First 4 return invalid-code error; 5th locks the code (`max_attempts`); requesting a new code issues a fresh OTP after cooldown.  
  > ✎ **Test Notes / Comment:**

- [ ] **2.3 Valid OTP Marks Account Email-Verified**  
  *Verification Steps:* Enter the valid 6-digit OTP on `VerifyEmailScreen`.  
  *Expected Result:* `email_verified_at` is set; verify banner disappears on `ProfileScreen`; account can now accept guardian requests.  
  > ✎ **Test Notes / Comment:**

- [ ] **2.4 Unverified User Blocked from Accepting Guardian Role**  
  *Verification Steps:* With an unverified Device B account, attempt to accept a guardian invite.  
  *Expected Result:* Server blocks with HTTP `403` prompting email verification first.  
  > ✎ **Test Notes / Comment:**

- [ ] **2.5 Forgot Password Non-Enumeration**  
  *Verification Steps:* Submit `ForgotPasswordScreen` with (a) an unknown email and (b) a real account email.  
  *Expected Result:* Both return identical HTTP `202` generic success copy and similar latency; only the real email receives the reset OTP.  
  > ✎ **Test Notes / Comment:**

- [ ] **2.6 Reset Password End-to-End**  
  *Verification Steps:* Enter reset OTP + new strong password on `ResetPasswordScreen`.  
  *Expected Result:* Old password stops working, new password logs in, all previous sessions are revoked, `password-changed` email arrives.  
  > ✎ **Test Notes / Comment:**

- [ ] **2.7 Brevo SMTP → HTTPS API Fallback**  
  *Verification Steps:* Temporarily verify email delivery with `BREVO_SMTP_PASS` invalid (local test) while `BREVO_API_KEY` is valid.  
  *Expected Result:* `MailService` logs SMTP failure and seamlessly falls back to `brevo-api`; email still delivers.  
  > ✎ **Test Notes / Comment:**

- [ ] **2.8 Brevo Bounce Webhook Authentication**  
  *Verification Steps:* `POST /api/webhooks/brevo` with (a) missing/wrong secret and (b) valid `X-Brevo-Secret` and a `hard_bounce` event for a test address.  
  *Expected Result:* Missing/wrong secret rejected (`401`/`503`); valid bounce sets `email_bounced_at` and skips future non-critical sends.  
  > ✎ **Test Notes / Comment:**

---

## 3. Account Deletion (SEC-6), Avatar & Privacy (0 / 8) ⏳

- [ ] **3.1 Local Account Deletion Request (7-Day Admin Review)**  
  *Verification Steps:* Open `SettingsScreen` → **Delete Account** → try wrong password, then correct password → optionally test `POST /api/auth/account/cancel-deletion`.  
  *Expected Result:* Wrong password returns `401`; correct password creates a 7-day `pending_review` deletion request (`deletion_status = 'pending_review'`), sends `account-deletion-requested`, and can be undone via `cancel-deletion` (`account-deletion-cancelled`). Permanent deletion executes on admin approval.  
  > ✎ **Test Notes / Comment:**

- [ ] **3.2 Google-Only Account Deletion Request Requires Email Confirmation**  
  *Verification Steps:* Submit a deletion request for a Google Sign-In test account with mismatched email, then matching email.  
  *Expected Result:* Mismatch blocked (`400`); exact match creates the 7-day `pending_review` request (cancellable via `cancel-deletion`); permanent deletion & Keychain cleanup occur after admin approval.  
  > ✎ **Test Notes / Comment:**

- [ ] **3.3 Last Active Admin Cannot Self-Delete**  
  *Verification Steps:* Attempt `DELETE /api/auth/account` when only one active `admin` exists.  
  *Expected Result:* Returns HTTP `409` protecting admin access.  
  > ✎ **Test Notes / Comment:**

- [ ] **3.4 Post-Deletion Anonymization in Guardian & Admin Views**  
  *Verification Steps:* After deleting a user who had an SOS alert and notifications, inspect Device B's notifications and Admin SOS queue.  
  *Expected Result:* Notifications show `"Deleted User"` with rounded coords (~100m), `audio_url` removed, `sos_events` notes redacted, `email_outbox` redacted, and Cloudinary audio/chat media purged.  
  > ✎ **Test Notes / Comment:**

- [ ] **3.5 Public Hazard Reports Strip Reporter Identity (`reporterDisplay` Exception)**  
  *Verification Steps:* Call `GET /api/reports` / `GET /api/reports/nearby` unauthenticated or as another citizen (for both anonymous and opted-in reports, plus `harassment`).  
  *Expected Result:* `userId`, `reporterEmail`, and `phone` are always absent. `reporterDisplay` (first name only) appears **only** when `show_reporter_name = true` and `category !== 'harassment'`.  
  > ✎ **Test Notes / Comment:**

- [ ] **3.6 Confirmation Email Sent on Deletion**  
  *Verification Steps:* Check inbox of the deleted non-bounced test account after admin approves deletion.  
  *Expected Result:* Receives `account-deleted` confirmation email (and `account-deletion-requested` / `account-deletion-cancelled` during the 7-day window).  
  > ✎ **Test Notes / Comment:**

- [ ] **3.7 Profile Avatar Upload & Delete (`010` Cloudinary `safora/avatars`)**  
  *Verification Steps:* Upload a profile avatar, verify it renders across restarts, delete it (and verify permanent account deletion purges it).  
  *Expected Result:* `avatar_url` and `avatar_public_id` update in `users`; Cloudinary asset under `safora/avatars` is removed on avatar delete or approved account deletion.  
  > ✎ **Test Notes / Comment:**

- [ ] **3.8 Admin 7-Day Deletion Request Queue (`010`)**  
  *Verification Steps:* Submit a deletion request from a test account → open Admin review queue → inspect `pending_review` entry → approve (or reject).  
  *Expected Result:* Approving triggers permanent deletion, Cloudinary purge (audio/chat media/avatar), anonymization, and `account-deleted` email; rejecting leaves the account active.  
  > ✎ **Test Notes / Comment:**

---

## 4. Verified Guardian Handshake (ACC-5) & Tiers (0 / 7) ⏳

- [ ] **4.1 Adding a Guardian Sends Single-Use Invite (Priority Tier 1/2/3)**  
  *Verification Steps:* On Device A (`ProfileScreen` → Add Contact), add Device B's email/phone with Priority Tier `1` (Primary).  
  *Expected Result:* Contact starts in `pending` state; Device B receives guardian request notification and invite email (7-day expiry).  
  > ✎ **Test Notes / Comment:**

- [ ] **4.2 Pending Guardian Does NOT Receive Live Walk or SOS Alerts**  
  *Verification Steps:* Before Device B accepts, trigger a Safe Walk or SOS drill on Device A.  
  *Expected Result:* Device B receives zero live GPS or SOS escalation pushes while still `pending`.  
  > ✎ **Test Notes / Comment:**

- [ ] **4.3 Accept Guardian Invite via App or Token Link**  
  *Verification Steps:* On Device B, accept the request from `ProfileScreen` (or via `POST /api/guardian/invites/:token/accept`).  
  *Expected Result:* Status flips to `accepted` (`accepted_at` set); Device A sees Device B as accepted with its tier badge.  
  > ✎ **Test Notes / Comment:**

- [ ] **4.4 Decline / Revoke / Block Guardian ("I Don't Know This Person")**  
  *Verification Steps:* Test declining a pending invite, removing an accepted guardian, and blocking a sender via `POST /api/guardian/links/:id/block`.  
  *Expected Result:* Blocked sender cannot re-invite Device B; revoked guardian immediately loses Safe Walk/SOS access.  
  > ✎ **Test Notes / Comment:**

- [ ] **4.5 Invite Resend Cooldown (10 min) & Daily Limit (10/day)**  
  *Verification Steps:* Tap **Resend Invite** twice within 1 minute on a pending contact.  
  *Expected Result:* Second attempt returns `429` with cooldown message.  
  > ✎ **Test Notes / Comment:**

- [ ] **4.6 Multi-Tier Contact Configuration (Tier 1, Tier 2, Tier 3)**  
  *Verification Steps:* Add/edit contacts across tiers `1`, `2`, and `3` in `ContactModal`.  
  *Expected Result:* Contacts sort by `priority_tier ASC` on reload and sync to native `SecureTokenStore`.  
  > ✎ **Test Notes / Comment:**

- [ ] **4.7 Guardian Sees Only Explicit Allowlisted Walks**  
  *Verification Steps:* With 2 accepted guardians, start a Safe Walk selecting only Guardian 1.  
  *Expected Result:* Guardian 2 cannot join that journey's Socket.IO room or read its live coordinates.  
  > ✎ **Test Notes / Comment:**

---

## 5. Escalation, Watchdog, Check-ins & Walks (0 / 10) ⏳

- [ ] **5.1 Tier 1 → Tier 2 → Tier 3 Escalation Ladder Timing**  
  *Verification Steps:* Trigger an SOS with Tier 1 & Tier 2 accepted guardians; do NOT acknowledge on Tier 1 for 2+ minutes.  
  *Expected Result:* Watchdog advances `sos_escalation_state` from Tier 1 → Tier 2 after ~2 min and records rows in `alert_deliveries`; Admin `SosAlertsPage` updates live.  
  > ✎ **Test Notes / Comment:**

- [ ] **5.2 "I'm On It" Ack Stops Escalation Ladder**  
  *Verification Steps:* On Device B (`NotificationScreen`), tap **I'm On It** (`POST /api/sos/:id/ack`) during Tier 1.  
  *Expected Result:* Ladder halts immediately; Tier 2 is never paged; Device A and Admin see `ACKED BY <Name>`.  
  > ✎ **Test Notes / Comment:**

- [ ] **5.3 Drill Isolation (`is_test = true`)**  
  *Verification Steps:* Trigger a Practice/Drill SOS from Device A.  
  *Expected Result:* Accepted guardians receive `[DRILL]`-tagged alert through the ladder; **Admin operations queue is NOT paged** and drill alerts are excluded from response-time analytics.  
  > ✎ **Test Notes / Comment:**

- [ ] **5.4 Lost-Contact Watchdog Escalation (3m / 6m / 12m)**  
  *Verification Steps:* Start Safe Walk → kill GPS/network on Device A and wait past 3 min (or inspect watchdog unit tests + 1 live check).  
  *Expected Result:* Soft check prompt sent at 3m, soft guardian notice at 6m, escalation at 12m unless resumed.  
  > ✎ **Test Notes / Comment:**

- [ ] **5.5 Overdue Arrival Watchdog (ETA + 10m / 15m / 20m)**  
  *Verification Steps:* Start a short Safe Walk and miss ETA without completing or extending.  
  *Expected Result:* Check-in/extend prompt fires past ETA+10m, soft notice at +15m, escalation at +20m.  
  > ✎ **Test Notes / Comment:**

- [ ] **5.6 Check-in Timer (`TRK-5`) Full Lifecycle**  
  *Verification Steps:* Open `HomeScreen` → **Check-in** (`CheckinModal`) → create a timer → test **Extend** (up to 3×) → test **"I'm OK"** → create another and let it expire.  
  *Expected Result:* Reminder fires before due time; **"I'm OK"** resolves cleanly; missed check-in escalates via watchdog.  
  > ✎ **Test Notes / Comment:**

- [ ] **5.7 "Walk With Me" Live Request (`TRK-12`)**  
  *Verification Steps:* Open `SafeWalkScreen` → enable **Walk With Me** toggle (no destination required, pick 10/15/20/30m duration) → start.  
  *Expected Result:* Walk starts with `type: 'walk_with_me'`; does NOT trigger false route-deviation alerts; auto-completes at `expected_arrival_at`.  
  > ✎ **Test Notes / Comment:**

- [ ] **5.8 Scheduled Walks CRUD (`TRK-13`)**  
  *Verification Steps:* Open `CheckinModal` → **Scheduled Walks** tab → create recurring walk, toggle active/inactive, reload modal, delete.  
  *Expected Result:* Persists cleanly in `scheduled_walks` DB table across app restarts.  
  > ✎ **Test Notes / Comment:**

- [ ] **5.9 Battery Dead-Man's Switch (`TRK-10`)**  
  *Verification Steps:* During an active Safe Walk when battery drops to `≤15%` / `≤10%` / `≤5%` (or simulated via test/emulator battery), observe prompt.  
  *Expected Result:* 30s cancelable warning modal appears; canceling prevents alert; letting it expire calls `POST /api/journeys/:id/battery-warning` (primary tier only, no loud audio).  
  > ✎ **Test Notes / Comment:**

- [ ] **5.10 All-Clear Push Sent When SOS Resolved / Walk Ended**  
  *Verification Steps:* Resolve an active SOS alert from Admin `SosAlertsPage` (or complete/cancel a Safe Walk).  
  *Expected Result:* All previously notified accepted guardians receive an All-Clear update; linked SOS chat thread gets `closed_at = NOW() + 24h`.  
  > ✎ **Test Notes / Comment:**

---

## 6. Basemap, English Search v2 & Routing (0 / 10) ⏳

- [ ] **6.1 Esri `World_Street_Map` Basemap Loads With Zero `tile.openstreetmap.org` Requests**  
  *Verification Steps:* Open `MapScreen` in light mode and dark mode (switch theme).  
  *Expected Result:* Key-free Esri `World_Street_Map` tiles load in full color (light/street mode) and CSS-inverted `.dark-canvas-tiles` (dark mode) with zero `tile.openstreetmap.org` requests (`cacheSurrounding10km` is a no-op stub).  
  > ✎ **Test Notes / Comment:**

- [ ] **6.2 All Country & City Labels Render in English**  
  *Verification Steps:* Zoom out on `MapScreen` and pan over Japan, China, Russia, Middle East, and India.  
  *Expected Result:* Labels display in **English** (`name:en` → `name:latin` fallback), NOT mixed foreign scripts.  
  > ✎ **Test Notes / Comment:**

- [ ] **6.3 Remote Map Style Config (`/api/geo/config`)**  
  *Verification Steps:* Call `GET /api/geo/config`; check `OpenMapView` loads cleanly.  
  *Expected Result:* Returns HTTPS `styleUrl` and `darkStyleUrl` with attribution.  
  > ✎ **Test Notes / Comment:**

- [ ] **6.4 Tiered Search Order: Dehradun → Uttarakhand → India → World**  
  *Verification Steps:* Search `"Clock Tower"`, `"DBUU"`, `"Rishikesh"`, `"AIIMS"`, `"Connaught Place"`, and `"Eiffel Tower"`.  
  *Expected Result:* Local Uttarakhand/Dehradun hits appear first; India searches never mix random foreign matches; `"Eiffel Tower"` returns France with country shown in address.  
  > ✎ **Test Notes / Comment:**

- [ ] **6.5 Search Abbreviation Expansion & Typo Tolerance**  
  *Verification Steps:* Search `"clok tower"`, `"ghantaghar"`, `"doon hosp"`, `"rajpur rd"`, `"railway stn"`.  
  *Expected Result:* Correctly resolves local landmarks and matches aliases/abbreviations.  
  > ✎ **Test Notes / Comment:**

- [ ] **6.6 Category-Intent PostGIS Search**  
  *Verification Steps:* Search `"hospital"`, `"police"`, `"thana"`, `"pharmacy"` while near Dehradun.  
  *Expected Result:* Returns nearest `safe_places` sorted by distance immediately.  
  > ✎ **Test Notes / Comment:**

- [ ] **6.7 Search Debounce (280ms) & `AbortController` Cancellation**  
  *Verification Steps:* Type rapidly `"clock tower dehradun"` and clear the box quickly.  
  *Expected Result:* No stale results flash after clearing; backend receives only settled queries.  
  > ✎ **Test Notes / Comment:**

- [ ] **6.8 Multi-Mode Routing (`walk`, `bike`, `scooter`, `car`) via `POST /api/route`**  
  *Verification Steps:* Plot a route on `MapScreen` and switch chips between **Walk**, **Bike**, **Scooter**, and **Car**.  
  *Expected Result:* Real server-computed geometry, distance, duration, and turn steps update for each mode.  
  > ✎ **Test Notes / Comment:**

- [ ] **6.9 Safest vs Fastest Route Ranking (`MAP-6`)**  
  *Verification Steps:* On `SafeWalkScreen`, plot a path near high-severity hazard reports.  
  *Expected Result:* Safest alternative ranks above hazard-heavy path (with `+30%` warning if safer path exceeds `1.3×` duration).  
  > ✎ **Test Notes / Comment:**

- [ ] **6.10 Recent Searches Saved Locally**  
  *Verification Steps:* Select a place in `MapScreen` or `SafeWalkScreen`; inspect AsyncStorage `@safora_recent_places`.  
  *Expected Result:* Saved deduplicated up to 8 recent places without crashing.  
  > ✎ **Test Notes / Comment:**

---

## 7. Hazards (11), Decay, Trust, EXIF & Geohash (0 / 9) ⏳

- [ ] **7.1 11th Hazard Category `damaged_bridge` End-to-End**  
  *Verification Steps:* Submit a `damaged_bridge` report from `MapScreen` (`HazardCategoryChips`) and filter/inspect it on Admin `HazardsPage`.  
  *Expected Result:* Accepted by DB & Zod, displays `#EA580C` **Damaged Bridge** chip/marker, and persists as static (`null` half-life) until cleared.  
  > ✎ **Test Notes / Comment:**

- [ ] **7.2 Unique Per-User `Still Present (+1)` Confirmation**  
  *Verification Steps:* Confirm another user's report twice from the same account, and try confirming your own report.  
  *Expected Result:* Self-confirmation blocked (`403`); duplicate vote from same user doesn't double-count.  
  > ✎ **Test Notes / Comment:**

- [ ] **7.3 Auto-Resolve After 2 Unique `Cleared` Votes**  
  *Verification Steps:* From 2 different citizen accounts, mark an active hazard as **Cleared**.  
  *Expected Result:* Report automatically transitions to `resolved`.  
  > ✎ **Test Notes / Comment:**

- [ ] **7.4 Atomic Duplicate Detection (30m / 2h Same Category)**  
  *Verification Steps:* Submit two identical-category reports within 30m and 2 hours from different accounts.  
  *Expected Result:* Second report links via `duplicate_of`, boosts parent's confirmation count, and avoids double-counting in safety score.  
  > ✎ **Test Notes / Comment:**

- [ ] **7.5 Per-Category Decay & Reporter Trust Score**  
  *Verification Steps:* Verify safety score updates differently for `waterlogging` (12h) vs `lighting` (14d) vs `landslide`/`damaged_bridge` (static), and check trusted vs disputed reporters affect weight.  
  *Expected Result:* Score reflects category decay, confirmation multiplier, and hidden `trust_score` (`0.5–2.0`).  
  > ✎ **Test Notes / Comment:**

- [ ] **7.6 Photo EXIF Sanity Check (`MAP-9e`)**  
  *Verification Steps:* Upload a photo whose JPEG EXIF GPS is >5 km away or >7 days old (or a normal photo / PNG).  
  *Expected Result:* Upload succeeds (non-blocking); far/old EXIF sets `exif_flagged = true` and shows `EXIF Flagged` badge on Admin `HazardsPage`; PNG/malformed images do not crash.  
  > ✎ **Test Notes / Comment:**

- [ ] **7.7 High-Severity Geohash Topic Push (`MAP-8`)**  
  *Verification Steps:* Create a new non-duplicate report with severity `4` or `5`.  
  *Expected Result:* Server attempts non-blocking FCM topic push to `hazard_<geohash5>` without slowing down report creation.  
  > ✎ **Test Notes / Comment:**

- [ ] **7.8 BIS Seismic Zone Multiplier (`WX-3`)**  
  *Verification Steps:* Compare score penalty of `landslide`/`road_hazard`/`damaged_bridge` in Dehradun (Zone IV `1.2×`) vs Chamoli (Zone V `1.35×`) vs Mumbai (`1.0×`).  
  *Expected Result:* Seismic categories receive Zone IV/V weighting in both `calculateSafetyScore` and `routingService`.  
  > ✎ **Test Notes / Comment:**

- [ ] **7.9 `POST /api/reports` Offline Queue Resilience**  
  *Verification Steps:* Turn off network → submit hazard report → reconnect.  
  *Expected Result:* Report queues in `@safora_offline_pending_reports` and syncs cleanly once online.  
  > ✎ **Test Notes / Comment:**

---

## 8. Weather, Quakes, Sachet, Safe Places & Audits (0 / 9) ⏳

- [ ] **8.1 Open-Meteo Weather Chip & 15-Min Cache (`WX-1`)**  
  *Verification Steps:* Open `MapScreen` in Dehradun; call `GET /api/weather?lat=30.3165&lng=78.0322` twice.  
  *Expected Result:* Weather chip shows temperature/condition (Home `WeatherGreetingCard` falls back directly to `https://api.open-meteo.com/v1/forecast` if proxy fails); second backend call hits `weather_cache` instantly; rain/fog displays caution banner. *(Note: Open-Meteo CC BY 4.0 attribution text is not yet rendered visibly in `WeatherGreetingCard.tsx` / `MapScreen.tsx`.)*  
  > ✎ **Test Notes / Comment:**

- [ ] **8.2 Weather Input Guards (Null Island & Out-of-Region)**  
  *Verification Steps:* Call `GET /api/weather?lat=&lng=` and `GET /api/weather?lat=35.68&lng=139.65`.  
  *Expected Result:* Both return HTTP `400` cleanly (no `(0,0)` coercion, no global cache DoS).  
  > ✎ **Test Notes / Comment:**

- [ ] **8.3 USGS Earthquake Poller (`WX-2`)**  
  *Verification Steps:* Call `POST /api/internal/quake-check` with `X-Internal-Secret` twice.  
  *Expected Result:* Returns `{"success":true,"checked":...,"inserted":...}`; duplicate quakes are ignored via `(source, external_id)` unique index; active advisories show on `MapScreen`.  
  > ✎ **Test Notes / Comment:**

- [ ] **8.4 Safe Places & Verified Safe Stops Overlay (`MAP-7` / `MAP-7b`)**  
  *Verification Steps:* On `MapScreen`, toggle the **Safe Stops / Places** overlay (default radius `5000 m`).  
  *Expected Result:* Nearby police, hospitals, clinics, pharmacies, and verified Safe Stops render cleanly via `OpenMapView` bridge. When DB rows `< 10`, supplements with 30-min cached live Overpass API (`fire_station`, `fuel`, `transit`, etc.).  
  > ✎ **Test Notes / Comment:**

- [ ] **8.5 SafetiPin 9-Factor Place Audit (`LOC-4`)**  
  *Verification Steps:* On `MapScreen`, tap **Rate Area** (`PlaceAuditModal`) → score all 9 factors (`1–5`) + note → submit.  
  *Expected Result:* Returns `201` with computed `overallScore`; reflected in `GET /api/place-audits/summary` and Admin `SafetyOpsPage`.  
  > ✎ **Test Notes / Comment:**

- [ ] **8.6 Manual Advisory Ordering (Extreme/Severe First)**  
  *Verification Steps:* Create a `minor` and an `extreme` advisory via Admin `SafetyOpsPage` → call `GET /api/advisories`.  
  *Expected Result:* `extreme` appears before `minor`; expired advisories are excluded.  
  > ✎ **Test Notes / Comment:**

- [ ] **8.7 `WX-1` Cached Waterlogging Multiplier Soft-Fail**  
  *Verification Steps:* With a cached heavy-rain row in `weather_cache`, check safety score for a `waterlogging` report; clear cache and re-check.  
  *Expected Result:* Heavy rain increases `waterlogging` penalty (`1.5×`); missing cache softly defaults to `1.0×` with zero error.  
  > ✎ **Test Notes / Comment:**

- [ ] **8.8 Soft-Fail Offline UX for Environment Services**  
  *Verification Steps:* Open `MapScreen` in airplane mode.  
  *Expected Result:* No scary error popups; weather chip/advisories simply hide quietly while map remains usable.  
  > ✎ **Test Notes / Comment:**

- [ ] **8.9 Sachet Keyword RSS Check (`POST /api/internal/sachet-check`)**  
  *Verification Steps:* Call `POST /api/internal/sachet-check` with `X-Internal-Secret` twice (and once without secret).  
  *Expected Result:* Unauthorized returns `401`; authorized polls NDMA `rss_india.xml` with keyword filtering (no CAP geometry polygon), deduplicates into `advisories` (`center_lat`, `center_lng`, `radius_km`), and publishes new matches to FCM topic `advisory-uttarakhand`.  
  > ✎ **Test Notes / Comment:**

---

## 9. Android Flavors, R8/ProGuard & Signing (0 / 7) ⏳

- [ ] **9.1 Signed `apk` Flavor Release Build Succeeds (R8/ProGuard ON)**  
  *Verification Steps:* Run `.\gradlew.bat :app:assembleApkRelease` inside `apps/mobile/android` with release keystore configured.  
  *Expected Result:* Build succeeds with `minifyEnabled = true`, `versionCode 2`, `versionName "2.0.0"`, outputting signed APK.  
  > ✎ **Test Notes / Comment:**

- [ ] **9.2 Signed `play` Flavor Release Bundle Succeeds**  
  *Verification Steps:* Run `.\gradlew.bat :app:bundlePlayRelease`.  
  *Expected Result:* Outputs signed AAB for Play Console with `SUPPORTS_AUTO_SMS=false` and `SUPPORTS_VOLUME_TRIGGER=false`.  
  > ✎ **Test Notes / Comment:**

- [ ] **9.3 Play Manifest Excludes Restricted Permissions**  
  *Verification Steps:* Inspect merged manifest of `play` build (`build/intermediates/merged_manifest/playRelease/...`).  
  *Expected Result:* Zero `SEND_SMS`, zero `BIND_ACCESSIBILITY_SERVICE`, zero `READ_PHONE_STATE`.  
  > ✎ **Test Notes / Comment:**

- [ ] **9.4 `apk` Manifest Excludes `SEND_SMS` and `READ_PHONE_STATE`**  
  *Verification Steps:* Inspect merged manifest of `apk` build.  
  *Expected Result:* Has `BIND_ACCESSIBILITY_SERVICE` (volume trigger only) — **NO `SEND_SMS`** (`TRK-8` removed, `SMS_SUPPORTED = false`) and **NO `READ_PHONE_STATE`**.  
  > ✎ **Test Notes / Comment:**

- [ ] **9.5 R8/ProGuard Smoke Test on Real Phone**  
  *Verification Steps:* Install the R8-minified `apkRelease` build on physical phone; test login, Google Sign-In, Keychain, OkHttp, Socket.IO, Safe Walk service, map WebView, and audio recording.  
  *Expected Result:* Zero `ClassNotFoundException`, `NoSuchMethodError`, or silent bridge crashes.  
  > ✎ **Test Notes / Comment:**

- [ ] **9.6 Release Build Security Flags (`allowBackup` & Cleartext)**  
  *Verification Steps:* Inspect merged release manifest.  
  *Expected Result:* `android:allowBackup="false"` and `android:usesCleartextTraffic="false"`.  
  > ✎ **Test Notes / Comment:**

- [ ] **9.7 Release Signing Guard Blocks Missing Keystore**  
  *Verification Steps:* Verify running release task without keystore props fails clearly unless `-PALLOW_DEBUG_SIGNING=true` is explicitly passed.  
  *Expected Result:* Fails fast with clear `IllegalStateException` message.  
  > ✎ **Test Notes / Comment:**

---

## 10. Native No-Unlock Triggers & Manual SMS (0 / 10) ⏳

- [ ] **10.1 Guard Mode Foreground Service (`specialUse` on Android 14–16)**  
  *Verification Steps:* Enable Guard Mode in `SettingsScreen` on Android 14/15/16 → lock phone → kill app from recents.  
  *Expected Result:* Persistent notification stays alive with **SOS** and **Stop** actions; service survives swipe-away.  
  > ✎ **Test Notes / Comment:**

- [ ] **10.2 Persistent Notification SOS Fires Without Unlocking (`guard_notification`)**  
  *Verification Steps:* Lock phone → pull shade → tap **SOS** on Guard Mode notification.  
  *Expected Result:* `NativeSosSender` fires `/api/sos` directly (no RN JS bridge needed) with `source: "guard_notification"`.  
  > ✎ **Test Notes / Comment:**

- [ ] **10.3 Quick Settings Tile Trigger (`quick_tile`)**  
  *Verification Steps:* Add Safora SOS tile to Android Quick Settings → tap it.  
  *Expected Result:* Dispatches SOS with `source: "quick_tile"` and updates tile status feedback.  
  > ✎ **Test Notes / Comment:**

- [ ] **10.4 Home Screen SOS Widget Trigger (`widget`)**  
  *Verification Steps:* Place Safora SOS widget on home screen → tap it.  
  *Expected Result:* Dispatches SOS via unexported `SaforaWidgetActionReceiver` with `source: "widget"`.  
  > ✎ **Test Notes / Comment:**

- [ ] **10.5 Shake Trigger (Screen On, `shake`)**  
  *Verification Steps:* Enable Guard Mode + Shake trigger in `SettingsScreen` → shake phone firmly 3× inside 1.2s with screen on.  
  *Expected Result:* Dispatches SOS with `source: "shake"`; no false triggers during normal walking.  
  > ✎ **Test Notes / Comment:**

- [ ] **10.6 Opt-In Volume Panic Accessibility Trigger (`apk` Only, `volume_pattern`)**  
  *Verification Steps:* On Android 13+ sideloaded `apk` build, read in-app disclosure (incl. **Restricted Settings** guidance) → enable in Accessibility Settings → press **Vol Up → Up → Down** within 1.5s.  
  *Expected Result:* Fires SOS with `source: "volume_pattern"`; normal volume up/down presses continue changing volume normally; `canRetrieveWindowContent="false"`.  
  > ✎ **Test Notes / Comment:**

- [ ] **10.7 In-App `HomeScreen` Manual `sms:` Composer (`TRK-8` Auto-SMS Removed)**  
  *Verification Steps:* Trigger SOS from `HomeScreen` on `apk` or `play` build.  
  *Expected Result:* Auto-SIM `SEND_SMS` is **removed** (`SMS_SUPPORTED = false`); `HomeScreen` opens the **manual `sms:` composer** with pre-filled alert details so the user taps Send explicitly.  
  > ✎ **Test Notes / Comment:**

- [ ] **10.8 Legacy `/api/sos/:id/sms-status` Compatibility Check *(Auto-SMS Removed)***  
  *Verification Steps:* Confirm no automatic `ACTION_SMS_SENT` / `ACTION_SMS_DELIVERED` broadcasts exist in `apk` or `play` builds.  
  *Expected Result:* No `SmsSentReceiver` or background `SmsManager` runs; `/api/sos/:id/sms-status` remains on the backend strictly for backwards compatibility.  
  > ✎ **Test Notes / Comment:**

- [ ] **10.9 Native Retry Queue (Offline → Online)**  
  *Verification Steps:* Turn on airplane mode → trigger Guard notification SOS → observe failure notification + SMS attempt → restore data → trigger next flush.  
  *Expected Result:* Pending SOS/SMS status queues persist in `safora_native_sos_retry_queue` `SharedPreferences` (without storing auth tokens) and survive app restart.  
  > ✎ **Test Notes / Comment:**

- [ ] **10.10 Logout Clears Native Keystore Config & Stops Guard Mode**  
  *Verification Steps:* Log out with Guard Mode enabled.  
  *Expected Result:* `GuardForegroundService` stops, persistent notification disappears, and native Keystore token/contacts are wiped.  
  > ✎ **Test Notes / Comment:**

---

## 11. Encrypted Medical Card & 18+ Consents (0 / 8) ⏳

- [ ] **11.1 Explicit 18+ Age Gate & Unbundled Consents (`AGE-1`)**  
  *Verification Steps:* Register a fresh account → inspect `TermsScreen`.  
  *Expected Result:* 18+ checkbox starts unchecked (blocks submit until ticked); location/mic/notifications/SMS toggles are unbundled; server stamps `age_confirmed_at` and `terms_accepted_at`.  
  > ✎ **Test Notes / Comment:**

- [ ] **11.2 Save, View, Update & Delete Encrypted Medical Card (`MED-1`)**  
  *Verification Steps:* On `ProfileScreen` → `MedicalCardModal`, enter blood group, allergies, conditions, medications, notes → save → reopen → delete.  
  *Expected Result:* DB table `medical_cards` stores ciphertext only (`payload_enc`, `iv`, `tag`, `key_version`); UI shows `ENCRYPTED` badge and decrypts cleanly for the owner.  
  > ✎ **Test Notes / Comment:**

- [ ] **11.3 No Plaintext Medical Fields Left in Profile Editor**  
  *Verification Steps:* Inspect `EditProfileModal` and Admin `UserDetailsModal`.  
  *Expected Result:* Zero plaintext medical inputs/display remain outside encrypted `medical_cards`.  
  > ✎ **Test Notes / Comment:**

- [ ] **11.4 Paged Verified Guardian Can View Card During Active Non-Drill SOS**  
  *Verification Steps:* Trigger real (non-drill) SOS on Device A → on Device B (`NotificationScreen`), tap **Medical Card**.  
  *Expected Result:* Displays decrypted emergency card cleanly for the paged accepted guardian.  
  > ✎ **Test Notes / Comment:**

- [ ] **11.5 Drill SOS & Non-Paged Users Blocked (`403`)**  
  *Verification Steps:* Try calling `GET /api/sos/:id/medical-card` on a drill SOS (as guardian or staff) and as an unpaged user.  
  *Expected Result:* Blocked with HTTP `403`.  
  > ✎ **Test Notes / Comment:**

- [ ] **11.6 Staff View Is Audited in `staff_audit_log`**  
  *Verification Steps:* On Admin `SosAlertsPage`, confirm audit warning dialog and view medical card for an active non-drill SOS.  
  *Expected Result:* Entry recorded in `staff_audit_log` (visible on Admin `SafetyOpsPage` → Audit Log tab) with `actorRole` and `outcome`.  
  > ✎ **Test Notes / Comment:**

- [ ] **11.7 Admin Clears Decrypted PHI on Alert Switch / Resolve / Unmount**  
  *Verification Steps:* View medical card for Alert A → switch to Alert B or resolve Alert A.  
  *Expected Result:* Decrypted medical card data immediately clears from screen state.  
  > ✎ **Test Notes / Comment:**

- [ ] **11.8 Empty Medical Card Save Blocked**  
  *Verification Steps:* Try submitting `MedicalCardModal` with all fields blank.  
  *Expected Result:* Validation blocks empty save cleanly (matches Zod `.refine`).  
  > ✎ **Test Notes / Comment:**

---

## 12. Staged Chat, Media & Duress Safety Codes (0 / 11) ⏳

- [ ] **12.1 Safe Walk & SOS Thread Chat (`CHT-1`)**  
  *Verification Steps:* Start a Safe Walk → tap **Chat** on active walk HUD (`SafeWalkScreen`) → message Device B (`NotificationScreen` → **Chat**).  
  *Expected Result:* Live messages arrive over Socket.IO with read ticks, quick replies, 500-char limit, and honest `"Stored on Safora servers (not E2EE)"` notice.  
  > ✎ **Test Notes / Comment:**

- [ ] **12.2 Offline Chat Queue & Auto-Flush**  
  *Verification Steps:* Turn off network → send a message in `ChatThreadModal` → reconnect and reopen thread.  
  *Expected Result:* Message queues locally in AsyncStorage and flushes automatically with `client_id` deduplication (no duplicates).  
  > ✎ **Test Notes / Comment:**

- [ ] **12.3 Thread Mute, Message Delete & Abuse Report**  
  *Verification Steps:* Mute thread, delete your own message, long-press peer message to report.  
  *Expected Result:* Mute persists; delete broadcasts `chat:deleted` live; report creates deduplicated `abuse_flags` entry.  
  > ✎ **Test Notes / Comment:**

- [ ] **12.4 Mutual Contacts & 1:1 Direct Chat (`CHT-2`)**  
  *Verification Steps:* Open `ContactsModal` from `ProfileScreen` or `HomeScreen` → send request → accept on Device B → launch 1:1 chat.  
  *Expected Result:* Direct thread opens only after mutual acceptance; non-contacts cannot start direct chats.  
  > ✎ **Test Notes / Comment:**

- [ ] **12.5 Block Contact Evicts Immediately From Socket Room**  
  *Verification Steps:* While both users are in a direct chat thread, Device A blocks Device B in `ContactsModal`.  
  *Expected Result:* Device B is evicted from the chat room immediately (`evictUserFromChatRooms`) and can no longer send messages.  
  > ✎ **Test Notes / Comment:**

- [ ] **12.6 Chat Photo Upload & Signed Expiring URL (`CHT-3`)**  
  *Verification Steps:* In `ChatThreadModal`, tap attach photo → choose image `≤500 KB`.  
  *Expected Result:* Uploads to Cloudinary with magic-byte check; renders preview using signed expiring URL; oversized/invalid file rejected cleanly.  
  > ✎ **Test Notes / Comment:**

- [ ] **12.7 Configure Secret Duress Codeword (`CHT-4`, Keychain + Encrypted Backup `011`)**  
  *Verification Steps:* Open `SettingsScreen` → try setting a trivial short codeword (`"help"`), then a valid phrase (`≥10 chars`, `≥3 words`, e.g. `"blue mango umbrella"`).  
  *Expected Result:* Trivial phrase rejected; strong phrase saved in Keychain (`WHEN_UNLOCKED_THIS_DEVICE_ONLY`) **and** backed up encrypted to `users.duress_codeword_enc` (`011`, AES-256-GCM) via `PUT /api/users/me/safety-codes`.  
  > ✎ **Test Notes / Comment:**

- [ ] **12.8 Duress Codeword Fires Silent SOS With Local Decoy Bubble**  
  *Verification Steps:* In `ChatThreadModal`, send the exact codeword phrase (also test smart quotes / extra punctuation / mixed case).  
  *Expected Result:* Appears ONLY as a normal local message on Device A (never sent to server/attacker), ZERO toast/countdown/vibration/self-modal on Device A, and silently triggers real SOS to guardians + staff!  
  > ✎ **Test Notes / Comment:**

- [ ] **12.9 Closed Thread Rejects New Messages & Uploads**  
  *Verification Steps:* Attempt posting a message/photo to a thread past `closed_at` (24h post-walk/SOS).  
  *Expected Result:* Server rejects cleanly without leaving orphaned Cloudinary files.  
  > ✎ **Test Notes / Comment:**

- [ ] **12.10 Account Switch Clears Codeword & Syncs Own Encrypted Codes (`011`)**  
  *Verification Steps:* Log out of User A and log into User B on the same phone.  
  *Expected Result:* User A's local codeword/PIN are cleared from Keychain and do not fire under User B; User B fetches only their own encrypted backup via `GET /api/users/me/safety-codes`.  
  > ✎ **Test Notes / Comment:**

- [ ] **12.11 Encrypted Safety Codes Sync & Eye Reveal Toggle (`011`)**  
  *Verification Steps:* Set duress PIN + codeword on Device A → log in on Device B (or reinstall) → open `SettingsScreen` and tap the **eye reveal toggle**.  
  *Expected Result:* Both values sync transparently via `GET/PUT /api/users/me/safety-codes` (stored as opaque AES-256-GCM envelopes in `users.duress_pin_enc` / `users.duress_codeword_enc`); eye toggle reveals/masks cleanly and never exposes codes in admin views or logs.  
  > ✎ **Test Notes / Comment:**

---

## 13. Anti-Coercion, Hindi, Haptics & Update Check (0 / 7) ⏳

- [ ] **13.1 `D8` "Who Can See Me Right Now" Modal**  
  *Verification Steps:* With an active Safe Walk, accepted guardian, and active check-in, open `SettingsScreen` → **Who Can See Me Right Now**.  
  *Expected Result:* Accurately shows live counts & items for `activeJourneys`, `activeGuardians`, `pendingInvites`, `activeCheckins`, and `activeSosAlerts`.  
  > ✎ **Test Notes / Comment:**

- [ ] **13.2 `D10` One-Tap Safe Exit**  
  *Verification Steps:* On a test account with active walk + accepted guardian, open `SettingsScreen` → **Safe Exit** → confirm.  
  *Expected Result:* Transactionally completes all active walks, invalidates pending invites, revokes all ward guardians, and unregisters from watchdog in one tap.  
  > ✎ **Test Notes / Comment:**

- [ ] **13.3 Hindi / English Toggle (`LOC-1`)**  
  *Verification Steps:* In `SettingsScreen`, toggle **Language** between English (`en`) and Hindi (`hi`), force-close, and reopen.  
  *Expected Result:* Preference persists in `@safora_pref_language` and Hindi label updates cleanly. *(Full multi-screen Hindi translation sweep is optional follow-up polish.)*  
  > ✎ **Test Notes / Comment:**

- [ ] **13.4 Distinct Tactile Haptic Patterns (`LOC-5`)**  
  *Verification Steps:* Trigger `sos`, `deviation`, `arrival`, and `checkin` events on physical Android device.  
  *Expected Result:* Each event plays a clearly distinguishable vibration pattern (and respects Settings haptic toggle).  
  > ✎ **Test Notes / Comment:**

- [ ] **13.5 In-App Update Banner (`ENG-7` `/api/app/version`)**  
  *Verification Steps:* Temporarily set `APP_LATEST_VERSION=2.1.0` (or `APP_CRITICAL_UPDATE=true`) on backend and relaunch `HomeScreen`.  
  *Expected Result:* Dismissible update banner appears pointing to the HTTPS releases URL.  
  > ✎ **Test Notes / Comment:**

- [ ] **13.6 `/api/app/version` Rejects Non-HTTPS `APP_RELEASES_URL`**  
  *Verification Steps:* Set `APP_RELEASES_URL=javascript:alert(1)` → call `GET /api/app/version`.  
  *Expected Result:* Safely falls back to the official HTTPS GitHub Releases URL.  
  > ✎ **Test Notes / Comment:**

- [ ] **13.7 Per-User Duress Calculator PIN (Still Rejects `9999`)**  
  *Verification Steps:* In `SettingsScreen`, try setting `9999` or `1234`, then set a non-trivial 4–6 digit PIN → trigger from `CalculatorDecoyModal`.  
  *Expected Result:* Trivial PINs rejected; custom PIN triggers silent SOS with zero visual alert.  
  > ✎ **Test Notes / Comment:**

---

## 14. Admin: SOS Dispatch Ops, PDF & Analytics (0 / 9) ⏳

- [ ] **14.1 Assign Responder (`ADM-1`) & Persistence Across Refresh**  
  *Verification Steps:* On Admin `SosAlertsPage`, select an active non-drill alert → assign responder name + phone → refresh the page.  
  *Expected Result:* Transaction writes `assigned_responder_*` + `sos_events` row; badge and responder info remain visible after page refresh.  
  > ✎ **Test Notes / Comment:**

- [ ] **14.2 Assigning Responder to Already-Resolved Alert Blocked**  
  *Verification Steps:* Select a `resolved` alert on `SosAlertsPage` (and test `POST /api/sos/:id/assign`).  
  *Expected Result:* Form is disabled in UI; direct API call returns HTTP `404`.  
  > ✎ **Test Notes / Comment:**

- [ ] **14.3 Dispatch Notes & Callback Logger**  
  *Verification Steps:* Add a dispatch note and log a callback outcome (`answered` / `no_answer` / `busy` / `unreachable`) on an active alert.  
  *Expected Result:* Both appear chronologically in the live Timeline immediately.  
  > ✎ **Test Notes / Comment:**

- [ ] **14.4 Mark False Alarm & Confirm Badge Persists**  
  *Verification Steps:* Click **Mark False Alarm** (with confirm + reason) → refresh page → check `AnalyticsPage`.  
  *Expected Result:* `FALSE ALARM` badge persists after refresh; `staff_audit_log` records action; `falseAlarmCount` / `falseAlarmRate` increments on `AnalyticsPage`.  
  > ✎ **Test Notes / Comment:**

- [ ] **14.5 Status Change Recorded in Timeline**  
  *Verification Steps:* Change alert status `dispatched` → `acknowledged` → `resolved` and reload Timeline.  
  *Expected Result:* `status_change` events appear in chronological order with actor name.  
  > ✎ **Test Notes / Comment:**

- [ ] **14.6 Download Evidence Packet — JSON (`ADM-4`)**  
  *Verification Steps:* Click **Download JSON** on an operational alert.  
  *Expected Result:* Downloads JSON containing disclaimer `"Generated by Safora; not certified evidence."`, `sha256Checksum`, alert, deliveries, timeline, and latest 500 breadcrumbs (`breadcrumbsTruncated` flag).  
  > ✎ **Test Notes / Comment:**

- [ ] **14.7 Download Evidence Packet — PDF (`ADM-4`)**  
  *Verification Steps:* Click **Download PDF** on an operational alert and open it in a PDF viewer.  
  *Expected Result:* Opens valid multipage `%PDF-1.4` file displaying disclaimer, SHA-256 digest (`X-Evidence-SHA256` header), alert summary, deliveries, timeline, and breadcrumb sample; fails closed (`500`) if audit log insert fails.  
  > ✎ **Test Notes / Comment:**

- [ ] **14.8 Response-Time Analytics Dashboard (`ADM-3`, IST Buckets)**  
  *Verification Steps:* Open Admin `AnalyticsPage` → inspect **SOS Response-Time Analytics** section.  
  *Expected Result:* KPI cards (`Total Alerts`, `Avg Ack Time`, `Avg Resolve Time`, `Guardian Ack Rate`, `False Alarm Rate`) and IST hourly/day-of-week Recharts bar charts render accurately (excluding drills).  
  > ✎ **Test Notes / Comment:**

- [ ] **14.9 Response-Time CSV Export**  
  *Verification Steps:* Click **Export CSV** on `AnalyticsPage`.  
  *Expected Result:* Downloads `safora-response-times.csv` with numeric summary metrics plus `hour_*` and `dow_*` rows.  
  > ✎ **Test Notes / Comment:**

---

## 15. Admin: Safety Ops, EXIF & Email Quota (0 / 7) ⏳

- [ ] **15.1 `/safety-ops` Is Strictly Admin-Only**  
  *Verification Steps:* Log into Web Admin as a `moderator` vs an `admin`.  
  *Expected Result:* `moderator` cannot see or open `/safety-ops` (`AdminOnlyRoute`); `admin` accesses all 3 tabs.  
  > ✎ **Test Notes / Comment:**

- [ ] **15.2 Manual Advisories CRUD (`LOC-3`)**  
  *Verification Steps:* On `SafetyOpsPage` → **Advisories** tab, publish a manual advisory (test paired `centerLat`/`centerLng` validation), verify it shows on mobile `MapScreen`, then delete it.  
  *Expected Result:* Partial coord pair rejected (`400`); valid advisory appears on mobile and writes `advisory_create`/`advisory_delete` to `staff_audit_log`.  
  > ✎ **Test Notes / Comment:**

- [ ] **15.3 Verified Safe Stops CRUD & Toggle (`MAP-7b`)**  
  *Verification Steps:* On `SafetyOpsPage` → **Verified Safe Stops** tab, search coordinates, add a new Safe Stop, verify it appears on mobile `MapScreen`, toggle inactive.  
  *Expected Result:* Inactive stop immediately disappears from mobile `GET /api/safe-places/nearby` and writes `safe_stop_create`/`safe_stop_update` audit logs.  
  > ✎ **Test Notes / Comment:**

- [ ] **15.4 Place Audits Summary Visible on `SafetyOpsPage`**  
  *Verification Steps:* After submitting a mobile `PlaceAuditModal` rating, search the same coordinates in `SafetyOpsPage` → Safe Stops tab.  
  *Expected Result:* Shows updated `auditCount` and average 9-factor score.  
  > ✎ **Test Notes / Comment:**

- [ ] **15.5 Medical & Evidence Audit Log Tab**  
  *Verification Steps:* Open `SafetyOpsPage` → **Audit Log** tab.  
  *Expected Result:* Displays chronological entries for `medical_card`, `evidence_packet_export`, `advisory_*`, `safe_stop_*`, and `sos_false_alarm`.  
  > ✎ **Test Notes / Comment:**

- [ ] **15.6 `HazardsPage` Shows `damaged_bridge` Filter & `EXIF Flagged` Badge**  
  *Verification Steps:* Filter by **Damaged Bridge** and inspect a report with `exifFlagged = true`.  
  *Expected Result:* Orange `Damaged Bridge` filter works; `EXIF Flagged` warning badge displays clearly; label says **Reported Timestamp**.  
  > ✎ **Test Notes / Comment:**

- [ ] **15.7 `DiagnosticsPage` Email Quota Card (`queuedCount` & Warning Threshold)**  
  *Verification Steps:* Open Admin `DiagnosticsPage` and inspect the **Daily Email Quota** card.  
  *Expected Result:* Displays `<sentTodayUtc> / 280 sent today`, accurate `queuedCount`, nominal/amber (`>= warnThreshold`)/red (`capReached`) badge.  
  > ✎ **Test Notes / Comment:**

---

## 16. CI, Security Hygiene & Stress Checks (0 / 6) ⏳

- [ ] **16.1 GitHub Actions CI Passes Green (All Jobs)**  
  *Verification Steps:* Push `update` branch (or PR to `main`) and inspect GitHub Actions run.  
  *Expected Result:* Shared types, backend build+tests (no `--passWithNoTests`), frontend build+tests, mobile `tsc`+tests, and gitleaks (`index.android.bundle` removed!) all pass green.  
  > ✎ **Test Notes / Comment:**

- [ ] **16.2 Dependabot Config Removed (Manual Dependency Review)**  
  *Verification Steps:* Confirm `.github/dependabot.yml` is absent from the repository.  
  *Expected Result:* Automated Dependabot PRs are disabled; dependency updates are tracked manually alongside informational `npm audit --omit=dev --audit-level=high` in CI.  
  > ✎ **Test Notes / Comment:**

- [ ] **16.3 Unknown `/api/sos/*` Route Returns `404` (Not `403`) for Citizens**  
  *Verification Steps:* As a regular `'user'`, call `GET /api/sos/does-not-exist-xyz`.  
  *Expected Result:* Returns HTTP `404` (single `authMiddleware`, no router shadowing).  
  > ✎ **Test Notes / Comment:**

- [ ] **16.4 Pre-Launch Secret Rotation Completed**  
  *Verification Steps:* Rotate any Brevo/MapTiler/HMAC/webhook test keys shared during development and update Render env vars.  
  *Expected Result:* Old keys revoked; live app runs strictly on rotated production keys.  
  > ✎ **Test Notes / Comment:**

- [ ] **16.5 Battery Optimization / Doze Survival Test (Real Device)**  
  *Verification Steps:* On Android 13–16 (Xiaomi/Realme/Samsung/Pixel), grant unrestricted battery, lock phone for 20+ minutes during Safe Walk + Guard Mode.  
  *Expected Result:* Location ticks, persistent notification, and watchdog keep running reliably without silent OS kill.  
  > ✎ **Test Notes / Comment:**

- [ ] **16.6 Full Monorepo Test Suite Passes With Live Internet**  
  *Verification Steps:* Run `npm test` on your developer machine with internet enabled (and `journeyOwnership.test.ts` mocked).  
  *Expected Result:* All **35/35 suites (`300/300` tests)** pass cleanly (backend 21/220, frontend 3/15, mobile 11/65) with no 5s Neon timeout failures.  
  > ✎ **Test Notes / Comment:**

---

## Sign-Off Record

| Field | Value |
|---|---|
| **Release Version** | `v2.0.0` (`versionCode 2`) |
| **Test Build Flavors** | `apkRelease` / `playRelease` |
| **Tester(s)** | __________________________ |
| **Devices Tested** | Device A: __________ · Device B: __________ |
| **Final Result** | `___ / 141 PASSED` |
| **Date Completed** | ____-__-__ |
