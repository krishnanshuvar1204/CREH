# CREH — Spec-Driven Development Tracker

> **Purpose:** single source of truth for AI-assisted, phase-by-phase development of CREH. It maps the PRD to the **actual codebase** so any agent (or human) can see what is done, what is partial, what is missing, and what to build next.
>
> **Baseline audited:** commit `58b8de5` on `main` (2026-11-17). Re-audit and update this file at the end of every phase.

---

## 0. How to use this file (AI agent protocol)

1. Read §1 (snapshot) and §3 (requirement tracker) first. Work only on the **current phase** (§6) unless told otherwise.
2. Every task has an ID (`P1-03`). Reference it in commits and PRs: `feat(P1-03): refresh token rotation`.
3. Before coding a task: restate its acceptance criteria, list files you will touch, check §4 (divergences) and §5 (decisions) for conflicts.
4. After finishing: tick the checkbox, update the FR status in §3, update the progress numbers in §1, and add a line to §9 (changelog).
5. Do **not** silently resolve an open decision (§5). Ask, or pick the stated default and log it.
6. Never mark `[x]` unless the acceptance criteria are verifiably met (test, curl, or manual check noted in changelog).

7. **Testing is manual (see §7a).** Do not add Jest/Supertest/Playwright/k6 suites. Instead, every task ends with a manual verification step the dev runs and records in the changelog.
8. **Mock data is the fallback (see §7b).** When an API call fails or returns nothing usable, the frontend shows clearly-labelled mock data from `frontend/src/mocks/`. Do not remove or replace fallbacks with error-only screens.

**Task checkbox legend:** `[ ]` not started · `[~]` built and AI-verified, **awaiting dev manual sign-off** · `[x]` signed off by a dev (checklist run, recorded in §9).

**Status legend:** ✅ Done · 🟡 Partial · ❌ Not started · ➕ Built but not in PRD · ⚠️ Built but conflicts with PRD/security

---

## 1. Snapshot (as of baseline)

| Item | State |
|---|---|
| Stack in use | React 19 + Vite + Tailwind v4 + react-map-gl/Mapbox + React Query + Axios (frontend); Express 5 + TypeORM + PostgreSQL/PostGIS (backend) |
| Stack in PRD but unused | *(baseline)* Redis/BullMQ, Zod, Zustand, Resend, Cloudinary, FCM, Jest/Playwright, Docker, CI. **Now:** all in use except FCM (P5-06 not built) and automated tests (dropped, D-007). |
| Backend size | ~14 files, ~900 LOC, 5 controllers, 6 entities, 1 router file (rest of routes inline in `index.ts`) |
| Frontend size | 5 pages + 2 components, ~2,300 LOC; UI polish is ahead of backend maturity |
| Tests / CI / Docker / migrations | Testing policy: **manual by devs** (no automated suites). Phase 0 added: migrations (`synchronize` off), `docker-compose.yml`, lint/typecheck/build CI workflow, `docs/manual-tests/` |
| Current phase | **Phase 8 — built, awaiting dev sign-off; P8-03 regression pass is the dev's to run** (Phases 0–7 also still awaiting sign-off; see §6). Snapshot sections 2–4 below describe the *original* audit baseline `58b8de5`; where Phase 0 changed things, the tracker rows are updated and marked. |
| Mock data | Discovery already falls back to hard-coded mock items when the API fails; policy is to keep and formalise this (§7b) |

**Overall v1 functional-requirement progress (34 FRs):** 23 done, 3 partial, 8 not started → **≈ 71 %** (Phases 1–7 built, awaiting sign-off) (done = 1, partial = 0.5).

| Epic | FRs | ✅ | 🟡 | ❌ | Approx. % |
|---|---|---|---|---|---|
| A Identity | 6 | 5 | 1 | 0 | 92 % |
| B Resources | 5 | 4 | 1 | 0 | 90 % |
| C Discovery | 5 | 5 | 0 | 0 | 100 % |
| D Requests | 6 | 0 | 4 | 2 | 33 % |
| E Notifications | 4 | 0 | 3 | 1 | 38 % |
| F Trust | 4 | 3 | 1 | 0 | 88 % |
| G Admin | 4 | 4 | 0 | 0 | 100 % |

---

## 2. What exists today (verified in code)

### Backend (`backend/src`)
- **Auth** — `POST /api/auth/register|login`; bcryptjs hash; JWT `{userId}` 1-day expiry; fallback secret `"supersecret"`. **No auth middleware anywhere**; identity is taken from request body/URL params (`requesterId`, `ownerId`, `senderId`, `:userId`).
- **Resources** — `GET /api/resources/nearby` (baseline; replaced in Phase 3 by `GET /api/discovery/nearby`); `POST /api/resources` (base64 image written to local `uploads/`); `POST /api/resources/seed` (dev helper exposed as a public route); `GET /api/users/:id/resources`.
- **Requests** — create / accept / pay (mock deposit) / return / review-return, `getUserRequests`. No reject, cancel, pickup, overdue, transactions or locking. No ownership/role checks.
- **Disputes** — list + resolve (admin identified only by frontend check `email === admin@creh.com`; the API is unprotected).
- **Reviews** — `POST /api/reviews`, `GET /api/users/:id/reviews`. Reputation is never recomputed.
- **Chat** — per-request messages with base64 photo attachments; frontend polls every 3 s. No participant check.
- **Entities** — `User, Resource, Request, Review, Dispute, Message`. `seed.ts` creates admin/test users and sample items.

### Frontend (`frontend/src`)
- Landing page, Auth page (user/admin toggle, token in `localStorage`), Discovery (Mapbox map, list, search, category chips derived from loaded data, free-only toggle, radius slider 1–N km, request modal), Dashboard (my listings, borrowing/lending request tracker, create-listing form with image + geolocation, return/report-damage flows), Admin dispute panel, Chat modal.
- Discovery falls back to **hard-coded mock items** inline in `DiscoveryPage.tsx` when the API call fails (intended behaviour; to be moved to `src/mocks/` and labelled, P0-09).
- Profile reputation is hard-coded `5.0`.

---

## 3. PRD requirement tracker

| FR | Requirement (short) | Status | Evidence / gap |
|---|---|---|---|
| A-1 | Register w/ hashed password | ✅ | bcryptjs in `AuthController`. (No input validation, no password rules.) |
| A-2 | Mandatory email verification | ✅ | **P1:** 6-digit code (hashed, 15 min, 5 attempts, 60 s resend cooldown) via `EmailProvider` (console/Resend); `POST /auth/verify`, `/auth/verify/resend`; `requireVerified` blocks create-listing and create-request. Awaiting sign-off. |
| A-3 | Profile (name, phone, address, avatar, bio) | ✅ | **P1:** `GET/PATCH /users/me` + Settings page (avatar is base64 → local disk until Phase 2 image storage). Awaiting sign-off. |
| A-4 | Home location via pin/geocode | ✅ | **P1:** `PUT /users/me/location` (pin or address via `Geocoder` adapter; Mapbox when `MAPBOX_ACCESS_TOKEN` set); register no longer hard-codes a location; Settings map picker. Discovery does not yet default to it (Phase 3, P3-04). Awaiting sign-off. |
| A-5 | Community verification + badge | 🟡 | **P1:** submission endpoint + `community_pending` status + badge component. Approval is manual (SQL) until the Phase 7 admin UI. |
| A-6 | Short-lived JWT + rotating refresh; validate every protected route | ✅ | **P0:** `requireAuth` on every protected route. **P1:** 15-min access token, hashed rotating refresh tokens with reuse detection, `/auth/refresh`, `/auth/logout`, frontend silent refresh; suspended/deleted users rejected. Awaiting sign-off. |
| B-1 | Create resource w/ full field set | ✅ | **P2:** title, description, category enum, `resource_type`, up to 5 images, `sharing_radius_m`, duration, location; owner edit via `PATCH`. Awaiting sign-off. |
| B-2 | Seven fixed categories | ✅ | **P2:** DB enum + Zod + UI chips/select use one fixed list (see D-009 for the assumed seven); old free text migrated. Awaiting sign-off. |
| B-3 | Signed direct-to-CDN uploads | ✅ | **P2:** `ImageStorage` adapter + `POST /resources/:id/images/sign`; Cloudinary signed upload when `CLOUDINARY_*` set, else local-disk fallback (D-004). Cloudinary path not exercised without an account. Awaiting sign-off. |
| B-4 | Edit / pause / soft-delete | ✅ | **P2:** `PATCH`/`DELETE /resources/:id` with owner checks, pause/resume, `deleted_at` soft delete (history kept, pending requests declined, blocked while an exchange is open). Awaiting sign-off. |
| B-5 | Availability AVAILABLE/RESERVED/BORROWED/UNAVAILABLE | 🟡 | **P2:** column renamed `availability`, `RESERVED` added. Nothing sets RESERVED until the Phase 4 approval flow. |
| C-1 | Map of nearby resources | ✅ | **P3:** `GET /discovery/nearby` + `DiscoveryPage`; centres on the saved home location, then device position; "Search this area" re-anchors. Awaiting sign-off. |
| C-2 | Radius ∈ {0.5,1,2,5 km} | ✅ | **P3:** `radius_m` validated against {500,1000,2000,5000} (default 5000); UI uses four fixed buttons. Awaiting sign-off. |
| C-3 | Filter by category **and availability** | ✅ | **P3:** server-side multi-category and availability (`AVAILABLE`/`RESERVED`/`BORROWED`, default `AVAILABLE`); paused items never listed. Awaiting sign-off. |
| C-4 | Sort by distance and recency | ✅ | **P3:** `sort=distance|recent` with `limit`/`offset` pagination and a total count. Awaiting sign-off. |
| C-5 | `ST_DWithin` + GiST index | ✅ | **P3:** `resources.location` is now `geography(Point,4326)` with a GiST index; `EXPLAIN` shows an index scan (see changelog). Awaiting sign-off. |
| D-1 | Request with dates/duration | 🟡 | Request has no dates/duration fields; only `security_deposit_amount`. |
| D-2 | Owner accept/reject; single active approval | 🟡 | **P0:** owner-only accept with state guard. Still no reject, no row lock, multiple ACCEPTED possible (Phase 4). |
| D-3 | Explicit state machine | 🟡 | Different machine (see §4). **P0:** each transition now checks role and current state (409 otherwise); not yet a single transition table. |
| D-4 | Approve→RESERVED, pickup→BORROWED | 🟡 | Resource stays AVAILABLE after accept; goes BORROWED on deposit payment; no pickup step. |
| D-5 | Return schedule + overdue flag | ❌ | No `due_date`, no sweep. |
| D-6 | Donations skip return | ❌ | `is_donation` stored but flow identical to loans. |
| E-1…E-3 | Notifications (in-app, email, reminders) | 🟡 | **P5:** `notifications` entity + API, BullMQ email queue with retry/backoff, reminder sweep, bell UI. Awaiting sign-off. E-4 (announcements) delivered with groups in **P6** (awaiting sign-off). |
| F-1 | Ratings & reviews after completion | ✅ | **P6:** only parties of a finished exchange, one per direction (unique index), rating 1–5, public lists expose `{id,name}` only, review prompt + profile UI. Awaiting sign-off. |
| F-2 | Reputation score derived | ✅ | **P6:** formula + async BullMQ recompute + Redis cache, `GET /users/:id/reputation`; UI shows the real score. Awaiting sign-off. |
| F-3 | Verified + milestone badges | ✅ | **P6:** computed from live stats (verified, first exchange, 5/25 exchanges, generous giver, super lender, top rated). Awaiting sign-off. |
| F-4 | Community groups & announcements | 🟡 | **P6:** open groups, join/leave, owner announcements → notifications (E-4). No invites/moderation/delete-group yet. Awaiting sign-off. |
| G-1 | Admin user list/search/suspend/verify | ✅ | **P7:** `/admin/users` search + filters, suspend/unsuspend (sessions revoked), community verification approve/decline, admin UI. Awaiting sign-off. |
| G-2 | Resource moderation + resolve reports | ✅ | **P7:** hide/restore/remove listings (`hidden_at`), report resolution can trigger them. Awaiting sign-off. |
| G-3 | User reports + moderation queue | ✅ | **P7:** `POST /reports`, oldest-first queue, resolve/dismiss with audit trail and reporter notice. Awaiting sign-off. |
| G-4 | Analytics dashboard | ✅ | **P7:** `GET /admin/analytics/summary` + Overview page. Awaiting sign-off. |

### Non-functional requirement status
| NFR | Status | Note |
|---|---|---|
| Security (JWT verify, ownership, validation, parameterized queries) | ✅ | **P8:** route-by-route audit ([docs/security-audit.md](docs/security-audit.md)); helmet, per-client read/write + content rate limits, 100 kB body default, HS256 pinned, production config guard, chat/lifecycle email leaks fixed, `npm audit` gate in CI. Residual risks listed in the audit (in-memory rate-limit store, tokens in localStorage). |
| Privacy (obfuscated location until approval) | 🟡 | **P3:** discovery, `GET /resources/:id` (non-owners) and the borrower's pending/rejected requests return a deterministic 100–300 m offset pin; distance rounded to 50 m. Exact pickup flows through once a request is accepted (reworked in Phase 4). |
| Performance (P95 < 300 ms) | 🟡 | **P8:** Redis discovery cache (geohash-8 cells, generation invalidation), GiST index. Not yet measured at scale (P8-03c spot check is manual). |
| Observability | ✅ | pino logs with request id, `/api/health`; **P8:** Sentry adapters for API, worker and browser (opt-in via DSN). No metrics dashboard (out of scope). |
| Maintainability (OpenAPI, typed, layered) | ✅ | **P8:** `docs/openapi.yaml` (served at `/api/openapi.yaml`), release baseline migration, architecture/ER doc, runbook. Coverage target replaced by manual checklists (§7a). |
| Usability (responsive, empty/loading/error states) | 🟡 | Good UI work. Mock-data fallback is intentional; it must be visibly labelled so it doesn't mask real failures (§7b). |

---

## 4. Divergences between PRD and codebase

| # | Area | PRD | Codebase | Recommended handling |
|---|---|---|---|---|
| V1 | Exchange flow | PENDING→APPROVED→BORROWED→RETURNED→COMPLETED; no money | PENDING→ACCEPTED→(mock deposit)→ACTIVE→RETURNED_PENDING_REVIEW→COMPLETED/DISPUTED→RESOLVED_* | See D-001. Default: **keep deposit/dispute as an optional layer** on top of the PRD state machine. |
| V2 | In-app chat | Out of scope v1 | Implemented (polling, photos) | See D-002. Default: keep, mark ➕, no further investment in v1. |
| V3 | Dispute/admin | Admin = users, moderation, reports, analytics | Admin = disputes only | Keep disputes; add PRD admin features in Phase 7. |
| V4 | IDs | UUID PKs | Auto-increment ints | See D-003. Default: keep ints (changing is churn with low value). |
| V5 | Status naming | lowercase/`APPROVED`, `BORROWED`, `RETURNED` | ~~`ACCEPTED`~~ → **P4:** `APPROVED`; `ACTIVE` (= PRD BORROWED) and `RETURNED_PENDING_REVIEW` kept; added `OVERDUE`, `CANCELLED`, `SUPERSEDED`. | Done (awaiting sign-off). |
| V6 | Geo column | `GEOGRAPHY(Point,4326)` | ~~`geometry` + cast~~ → **P3:** `resources.location` is `geography` + GiST. `users.location` stays `geometry` (private, never searched). | Done (awaiting sign-off). |
| V7 | Radius | metres, fixed set, `sharing_radius_m` | ~~km decimal, free~~ → **P2:** `sharing_radius_m` in {500,1000,2000,5000}. Discovery search radius is now the same fixed set (P3). | Done for sharing radius (awaiting sign-off). |
| V8 | Images | `image_urls[]` via Cloudinary signed upload | ~~single `image_url`~~ → **P2:** `image_urls[]` + signed-upload adapter (resources). Avatars/chat still base64 → local disk. | Done for resources (awaiting sign-off). |
| V9 | Resource status | `availability` + `deleted_at` | ~~`status`~~ → **P2:** `availability` (+`RESERVED`) and `deleted_at`. | Done (awaiting sign-off). |
| V10 | Users | role, verification_status, phone, address… | name/email/hash/rep/location/**role** | `role` (P0) and profile/verification/suspension fields (P1) done. |
| V11 | Request fields | dates, due_date, timestamps, `owner_id` | **P4:** `owner_id`, `requested_start/end`, `due_date`, `approved_at/picked_up_at/returned_at` | Done (awaiting sign-off). |
| V12 | Map provider | Mapbox recommended | Mapbox ✅ | Aligned. |
| V13 | Layering | modules: auth/users/resources/geo/requests… + services | ~~fat controllers, inline routes~~ → **resolved in P0**: routes → controllers → services, Zod schemas, middleware | Done (awaiting sign-off). |
| V14 | Schema mgmt | migrations | ~~`synchronize: true`~~ → P0 migrations → P4–P7 `db:setup` (synchronize) → **P8: `ReleaseBaseline` migration is the source of truth**; `db:setup` local-only; `db:baseline` adopts existing dev DBs | Done (awaiting sign-off). |

---

## 5. Decisions log (open items need the project owner)

| ID | Decision | Default if unanswered | Status |
|---|---|---|---|
| D-001 | Keep mock security-deposit/escrow + dispute flow? | Keep as optional per-request deposit (`deposit_amount` null ⇒ no deposit); unify state names with PRD | **DEFAULT APPLIED in P4 — please confirm** |
| D-002 | Keep chat though PRD defers it? | Keep as-is (➕), freeze scope | **OPEN** |
| D-003 | Migrate int IDs → UUID? | No | **OPEN** |
| D-004 | Real third-party providers now or adapters + local fallbacks first? | Adapter interface + local/console implementation first; plug Resend/Cloudinary in their phase | **OPEN** |
| D-005 | Timeline / team size (PRD assumes 9 × 2-week sprints for a pair) | Solo, phases are effort-based, no fixed dates until set in §6 | **OPEN** |
| D-006 | Distance unit exposure (km in UI vs metres in API) | UI shows m/km, API uses metres | **OPEN** |
| D-007 | Testing approach | **Manual testing by devs**; no automated test suites in v1. Supersedes PRD §12 | **DECIDED** |
| D-009 | The PRD seven categories and `resource_type` values are not in the repo | **Assumed** categories `tools, electronics, outdoors, furniture, kitchen, books, other` and `resource_type` in `LOAN, DONATION` (kept in sync with `is_donation`). If the PRD differs: change one enum, `frontend/src/lib/resourceMeta.ts`, and add a migration | **ASSUMED — please confirm** |
| D-008 | Failure behaviour of frontend data calls | **Fall back to mock data** (labelled "Demo data") instead of error-only screens | **DECIDED** |

---

## 6. Phased plan

> **Timeline note:** the PRD's 18-week / 9-sprint calendar does not match this project's actual starting point (frontend ahead, backend foundations missing, escrow/chat/dispute scope added). Phases below are **effort-based** (story points, PRD scale) with a blank **Target** column for you to fill once D-005 is settled. At solo velocity (~10–13 SP per 2 weeks) the remaining ~165 SP ≈ 26–33 weeks; with a pair ≈ 14–16 weeks.

| Phase | Theme | PRD sprint | Remaining SP | Target date | Status |
|---|---|---|---|---|---|
| 0 | Stabilize & align foundation (new) | 0 (+ gaps) | ~0 (dev sign-off pending) | _TBD_ | 🟡 built, awaiting sign-off |
| 1 | Identity & user management | 1 | ~0 (dev sign-off pending) | _TBD_ | 🟡 built, awaiting sign-off |
| 2 | Resource sharing core | 2 | ~0 (dev sign-off pending) | _TBD_ | 🟡 built, awaiting sign-off |
| 3 | Location-based discovery | 3 | ~0 (dev sign-off pending) | _TBD_ | 🟡 built, awaiting sign-off |
| 4 | Request & exchange lifecycle | 4 | ~0 (dev sign-off pending) | _TBD_ | 🟡 built, awaiting sign-off |
| 5 | Notifications | 5 | ~0 (dev sign-off pending) | _TBD_ | 🟡 built, awaiting sign-off |
| 6 | Trust & community | 6 | ~0 (dev sign-off pending) | _TBD_ | 🟡 built, awaiting sign-off |
| 7 | Admin & moderation | 7 | ~0 (dev sign-off pending) | _TBD_ | 🟡 built, awaiting sign-off |
| 8 | Hardening & release | 8 | ~4 (P8-03 manual regression) | _TBD_ | 🟡 built, regression pass pending |

### Phase 0 — Stabilize & align foundation  *(blocking; do first)*
**Goal:** make the existing code safe to build on. Nothing below adds user-visible features.
- [~] **P0-01** Add `auth` middleware (verify JWT → `req.user`); remove all identity-from-body/param usage (`requesterId`, `ownerId`, `senderId`, `:userId`) in favour of `req.user.id`. *(3 SP)*
- [~] **P0-02** Move inline routes out of `index.ts` into `routes/*.routes.ts`; introduce `services/` layer; remove `/api/resources/seed` from production routes (dev-only). *(3 SP)*
- [~] **P0-03** Zod validation schemas at API boundary (auth, resource, request, review, chat); central error handler; consistent error shape. *(3 SP)*
- [~] **P0-04** Env config: required `JWT_SECRET` (no fallback), `.env.example` for backend + frontend (`VITE_API_URL`, `VITE_MAPBOX_TOKEN`), restricted CORS. *(2 SP)*
- [~] **P0-05** Turn off `synchronize`; set up TypeORM migrations with baseline migration; enable PostGIS extension in migration. *(3 SP)*
- [~] **P0-06** Add `role` (`member|admin`) to `User`; replace every `email === "admin@creh.com"` check (frontend + backend) with role; admin-only guard for `/api/disputes*`. *(2 SP)*
- [~] **P0-07** Dev tooling: backend lint + typecheck scripts, `docker-compose.yml` (Postgres+PostGIS, Redis), optional GitHub Actions (lint→typecheck→build only; no test job). Create `docs/manual-tests/` with a checklist template (§7a). *(3 SP)*
- [~] **P0-08** Structured logging (pino) + request-id; keep `/api/health` incl. DB check. *(2 SP)*
- [~] **P0-09** Frontend: central axios instance with auth header + 401 handling; move inline mock data to `frontend/src/mocks/` with a small `withMockFallback(fetcher, mock)` helper and a visible "Demo data" badge when active; use `zustand` or React Query for auth state. *(2 SP)*
- [~] **P0-10** Rewrite root `README.md` to match reality (run steps, env, scripts); link this SPEC. *(1 SP)*

**Exit criteria:** all mutating routes reject unauthenticated calls; a non-owner cannot accept/return/review someone else's request (verified manually with two accounts); lint/typecheck pass; fresh clone runs via `docker compose up` + `npm run migration:run && npm run seed`; Phase 0 manual checklist signed off.

**Build notes / deviations (2026-11-18):**
- Checklist: [docs/manual-tests/phase-0.md](docs/manual-tests/phase-0.md). To close the phase, a dev runs it and ticks it, then flips `[~]` → `[x]` above.
- Identity now comes only from the JWT. API paths changed: `/users/:id/requests|resources` → `/users/me/requests|resources`; request bodies no longer carry `requesterId`/`ownerId`/`senderId`/`reviewerId`.
- `password_hash` and `users.location` are `select: false`, so they are never serialized in API responses.
- Backend "lint" is a TypeScript typecheck alias (no ESLint added). CI runs typecheck + frontend lint/build only (no tests, per D-007).
- Mock fallback applies to Discovery, Dashboard and Admin reads. Chat polling is exempt (a fake conversation would mislead); chat errors surface normally.
- `uploads/` image handling still base64 → local disk (Phase 2 replaces it), now limited to PNG/JPEG/WebP/GIF and 8 MB.
- Deliberately not changed: ID type (D-003), deposit/dispute and chat flow (D-001/D-002 still open), category free text.
- Local setup needs a new `JWT_SECRET` in `backend/.env`; existing dev DBs must be recreated before running migrations (see README).

### Phase 1 — Identity & user management  *(FR-A-1…6)*
- [~] **P1-01** User schema: `phone, address, avatar_url, bio, verification_status, role, deleted/suspended_at`. *(2 SP)*
- [~] **P1-02** Email adapter (`EmailProvider` interface; console impl + Resend impl); verification code/token table; `POST /auth/verify`, resend. Block create-listing/request for `unverified`. *(8 SP, see D-004)*
- [~] **P1-03** Access token (15 min) + rotating refresh token (hashed in DB), `POST /auth/refresh`, logout/revoke; frontend silent refresh. *(5 SP)*
- [~] **P1-04** `GET/PATCH /users/me`; profile page UI (edit name, phone, bio, avatar). *(3 SP)*
- [~] **P1-05** `PUT /users/me/location`: map pin + Mapbox geocoding server-side; stop hard-coding register location; location setup step in onboarding. *(5 SP)*
- [~] **P1-06** Community verification submission + `POST /users/me/verify-community` + verified badge component. *(3 SP)*
- [~] **P1-07** Rate limit auth endpoints; password policy. *(1 SP)*

**Exit:** register → receive email → verify → set home location → see profile with badge.

**Build notes / deviations (2026-11-24):**
- Checklist: [docs/manual-tests/phase-1.md](docs/manual-tests/phase-1.md). A dev runs it, ticks it, then flips `[~]` → `[x]`.
- Migration `Phase1Identity` adds the user columns, `email_verifications` and `refresh_tokens`. Existing users are **grandfathered as `email_verified`**; the old hard-coded placeholder home location is cleared. Seed users are pre-verified.
- D-004 default applied: `EMAIL_PROVIDER=console` (code printed in the API log) or `resend` (needs `RESEND_API_KEY`, `EMAIL_FROM`). Geocoding is an adapter too: Mapbox server-side when `MAPBOX_ACCESS_TOKEN` is set, otherwise address search returns 503 and users drop a pin / use browser geolocation.
- Verification statuses: `unverified → email_verified → community_pending → community_verified`. Community approval has no admin UI yet (Phase 7); approve by SQL for now. Submission requires a verified email and a saved home location.
- Auth responses now return `{ token, refreshToken, user }`; `POST /auth/verify` and `/auth/verify/resend` require a (not necessarily verified) session. Login deliberately does **not** enforce the new password policy, so seeded `test`/`admin` passwords still work.
- Refresh tokens: opaque, SHA-256 hashed, 30-day TTL (`REFRESH_TOKEN_TTL_DAYS`), single-use; re-using a rotated token revokes its whole family. Logout revokes the family. Tokens are kept in `localStorage` (same exposure as the old access token); httpOnly cookies are a Phase 8 hardening option. Sessions created before this change have no refresh token and need one re-login.
- `JWT_EXPIRES_IN` default is now `15m`. Rate limits are in-memory per process (fine for one API instance; revisit with Redis in Phase 8) and can be disabled with `RATE_LIMIT_ENABLED=false`.
- Discovery still centres on the map pan position; defaulting to the saved home location is P3-04. Avatar upload reuses the base64 local-disk path until Phase 2.
- Not changed: soft-delete/suspend have no endpoints yet (columns exist and are enforced at auth; admin tooling is Phase 7).

### Phase 2 — Resource sharing core  *(FR-B-1…5)*
- [~] **P2-01** Migration `Phase2Resources`: `resource_type`, `image_urls[]`, `availability` (+`RESERVED`), `deleted_at`, `sharing_radius_m` (500/1000/2000/5000, CHECK constraint), category enum (7 values; existing free text mapped). *(5 SP)*
- [~] **P2-02** `GET /resources/:id`, `PATCH`, `DELETE` (soft) with ownership checks; pause/resume (`UNAVAILABLE`); `GET /resources/options`. *(5 SP)*
- [~] **P2-03** `ImageStorage` adapter + `POST /resources/:id/images/sign`, `POST/DELETE /resources/:id/images`; Cloudinary signed upload with local fallback. *(6 SP)*
- [~] **P2-04** Frontend: shared create/edit form (7 categories, type, multi-image, radius from fixed set, duration, map pin / use my location), edit/pause/delete on dashboard, Discovery uses fixed categories and `image_urls`. *(5 SP)*
- [~] **P2-05** Only email-verified users may create, edit or add images (delete stays allowed). *(1 SP)*

**Exit:** a verified user can create, edit, pause/resume and delete a listing with several photos; deleted items vanish from discovery but keep request history.

**Build notes / deviations (2026-11-28):**
- Checklist: [docs/manual-tests/phase-2.md](docs/manual-tests/phase-2.md). A dev runs it, ticks it, then flips `[~]` → `[x]`.
- Migration is data-preserving and reversible. Existing km radii are rounded up to the next allowed value and capped at 5 km, so old 10-20 km listings become 5 km. Discovery's own search radius (free km slider) is unchanged until Phase 3.
- Listing creation no longer accepts `imageBase64`; the client creates the item, then attaches photos (`sign` → direct upload → `POST /images`, or base64 on the local provider). A failed photo upload leaves the item saved and tells the user to retry via Edit.
- `owns(url)` guards `POST /images {url}` so only our storage URLs can be attached. Cloudinary assets are not deleted remotely when a photo is removed (needs the admin API); local files are.
- Request history uses `withDeleted` so exchanges for a soft-deleted item still load. Deleting declines PENDING requests; ACCEPTED/ACTIVE/RETURNED_PENDING_REVIEW/DISPUTED block deletion (409).
- `GET /resources/*` returns only public owner fields (`id`, `name`, `reputation_score`). Exact-location obfuscation is still Phase 3 (P3-03).
- D-009 (category list and `resource_type` values) is an assumption and needs the owner to confirm against the PRD.
- Noted, not changed: `/users/me/requests` returns the counterparty's full user object (email, phone, etc.). This predates Phase 2; tighten it in Phase 4 (requests rework) or the Phase 8 security pass.

### Phase 3 — Location-based discovery  *(FR-C-1…5)*
- [~] **P3-01** Migrate `location` columns to `geography(Point,4326)` + GiST index; update queries. *(3 SP)*
- [~] **P3-02** `GET /discovery/nearby` with validated params: radius ∈ {500,1000,2000,5000} m, `category[]`, `availability`, `sort=distance|recent`, limit/pagination; exclude soft-deleted/hidden. *(5 SP)*
- [~] **P3-03** Location obfuscation: snapped/jittered coordinates in discovery; exact pickup returned only after approval (depends on P4). *(3 SP)*
- [~] **P3-04** Frontend: discrete radius selector, multi-category + availability filters server-driven, sort control; home-location default centre. *(4 SP)*
- [~] **P3-05** Manual verification: seed fixtures at known distances and confirm each radius includes/excludes the right items; run `EXPLAIN ANALYZE` in psql and confirm an index scan; eyeball response time at 5 km (target < 300 ms). Record results. *(2 SP)*

**Exit:** discovery returns the right items for each radius/filter/sort via an index scan, and no public response carries an exact coordinate.

**Build notes / deviations (2026-11-30):**
- Checklist: [docs/manual-tests/phase-3.md](docs/manual-tests/phase-3.md). A dev runs it, ticks it, then flips `[~]` → `[x]`. `npm run seed:discovery` creates the fixtures at known distances.
- **Breaking API change:** `GET /resources/nearby` (with `radiusKm`) is removed. Use `GET /discovery/nearby?lat&lng&radius_m&category&availability&sort&limit&offset`. `category` and `availability` accept repeated or comma separated values. Response: `{ items, total, limit, offset, has_more }`; each item has `distance_m` (rounded to 50 m) and an obfuscated `location`; owner is `{ id, name, reputation, verification_status }`.
- Migration `Phase3Discovery` converts only `resources.location` (the searched column). It also adds a partial index on `(availability, created_at DESC) WHERE deleted_at IS NULL`. It is reversible. `users.location` stays `geometry` (private, never searched).
- Filtering uses the real location and the owner's `sharing_radius_m` (`ST_DWithin` twice), but responses only carry the obfuscated pin. Offset is an HMAC of the listing id (key: `JWT_SECRET`), 100–300 m in a fixed direction, so repeated calls cannot be averaged out. Rotating `JWT_SECRET` moves every pin to a new offset (harmless).
- Also obfuscated: `GET /resources/:id` for everyone but the owner (uses a new non-failing `optionalAuth`), and the resource in `/users/me/requests` for the borrower while the request is `PENDING`/`REJECTED`. The borrower sees the exact point once the request is accepted. Phase 4 must keep that rule when states are renamed.
- Availability filter allows `AVAILABLE`, `RESERVED`, `BORROWED`; paused (`UNAVAILABLE`) items are never listed. Listings by suspended or deleted owners are excluded. No "hidden by admin" flag exists yet (Phase 7).
- Frontend: search is anchored at an *origin* (saved home location → device position → default) rather than the live pan position; panning shows "Search this area". Category, availability, radius and sort are server-driven; text search and "Free items only" still refine the loaded page client-side. "Load more" uses `useInfiniteQuery` (page size 20). Mock fallback (`mockDiscovery`) honours the same filters and places demo pins around the origin.
- Search-radius default is 5 km in both API and UI (assumption: the earlier 15 km default was arbitrary and C-2 sets no default).
- Not changed: the request modal still sends the mock $50 deposit (D-001), and exact-location *reveal* UI after approval belongs to P4-06.

### Phase 4 — Request & exchange lifecycle  *(FR-D-1…6, §8)*
- [~] **P4-01** Resolve D-001; define final state enum + legal-transition table in one `requestStateMachine.ts` (unit-tested). Add: `requested_start/end`, `due_date`, `owner_id`, `approved_at/picked_up_at/returned_at`, `OVERDUE`, `CANCELLED`, `SUPERSEDED`. *(5 SP)*
- [~] **P4-02** Endpoints: create (with dates), approve, reject, cancel, pickup, return, with ownership + state guards (replaces accept/pay/review-return or maps onto them). *(5 SP)*
- [~] **P4-03** Locked approval transaction (`SELECT … FOR UPDATE`; resource→RESERVED; supersede competing requests) + manual concurrency check (two browsers/curl scripts approving two requests for the same item at once; exactly one succeeds). *(7 SP)*
- [~] **P4-04** Donations skip return (→COMPLETED on pickup). *(1 SP)*
- [~] **P4-05** Overdue flagging (partial index on `due_date`; sweep hook for Phase 5 scheduler). *(2 SP)*
- [~] **P4-06** Frontend: request form with dates, owner/borrower dashboards updated to new statuses; reveal exact pickup after approval. *(4 SP)*
- [~] **P4-07** Decide fate of deposit/dispute under new states and implement accordingly. *(per D-001)*

**Build notes / deviations (2026-11-30):**
- Checklist: [docs/manual-tests/phase-4.md](docs/manual-tests/phase-4.md). A dev runs it, ticks it, then flips `[~]` → `[x]`.
- **D-001 default applied:** the deposit is an *optional* mock layer. `security_deposit_amount` null/0 means no deposit and no payment step; if set, the borrower pays after approval (`POST /requests/:id/pay`) and the owner cannot confirm pickup until it is paid. Dispute flow (owner reports an issue after return → admin rules) is unchanged. The frontend no longer hard-codes a $50 deposit; the request form has an optional amount field.
- **State machine:** `backend/src/services/requestStateMachine.ts` holds the whole transition table (action × actor × from-state → to-state); every status change calls `transition()`, which throws 403 for the wrong party and 409 for the wrong state. It is verified through the manual checklist, not unit tests (§7a).
- **Breaking API change:** `POST /requests/:id/accept` is replaced by `/approve`. New: `/reject`, `/cancel`, `/pickup`. Kept: `/pay` (optional deposit), `/return`, `/review-return`. `POST /requests` takes `requested_start`/`requested_end` (calendar days; required for loans, ignored for donations) and is validated against the item's `lending_duration_days` (default cap 90 days); the start may not be in the past (one day of timezone slack).
- **Approval transaction (P4-03):** every action runs in a transaction that locks the resource row (`FOR UPDATE`), then the request row, and re-checks the state under the lock. Approving requires the item to be `AVAILABLE`, sets it `RESERVED`, and flips all other `PENDING` requests for that item to `SUPERSEDED`. A partial unique index (`UQ_requests_one_occupying_per_resource`) makes a double-booked item impossible even if application code is wrong. Cancelling an approved request frees the item, but requests already `SUPERSEDED` stay so; those borrowers must ask again.
- **Pickup:** confirmed by the *owner*. Loans become `ACTIVE`, the item `BORROWED`, and `due_date` is the end (UTC) of the last requested day. Donations go straight to `COMPLETED` and the item to `UNAVAILABLE` (given away, P4-04).
- **Overdue (P4-05):** `markOverdueRequests()` flips `ACTIVE` requests past `due_date` to `OVERDUE` (partial index `IDX_requests_due_active`). `index.ts` runs it at boot and every `OVERDUE_SWEEP_MINUTES` (default 15, 0 disables) with a plain timer. Phase 5 replaces the timer with a BullMQ repeatable job and uses the returned ids for notifications. A borrower can still return an `OVERDUE` item.
- **Privacy (P3-03 follow-up):** the exact pickup location is shown to the borrower only from `APPROVED` onward; `PENDING/REJECTED/CANCELLED/SUPERSEDED` keep the obfuscated pin. `GET /users/me/requests` now returns counterparties as `{ id, name, reputation, verification_status }` (closes the email/phone leak noted after Phase 2).
- Schema is created by `npm run db:setup` (entities → `synchronize`); there is **no Phase 4 migration file**. `ACCEPTED` rows in an older database are not converted; recreate the dev database.
- Frontend: request form with dates and optional deposit; dashboards show dates, due date, deposit state and an "Exact pickup spot" link, with Approve/Decline/Cancel/Confirm pickup/Return actions per role; mock fixtures updated.
- Not changed: reviews are still allowed for any request party regardless of status (tightened in P6-01); chat remains available once a request is decided.

### Phase 5 — Notifications  *(FR-E-1…4)*
- [~] **P5-01** `notifications` entity + `GET /notifications?unread=`, `POST /:id/read`, read-all. *(5 SP)*
- [~] **P5-02** BullMQ queue + worker process; email job with retries/backoff via `EmailProvider`. *(5 SP)*
- [~] **P5-03** Repeatable reminder sweep (borrow-due-soon, return-due, overdue escalation) + delayed one-offs. *(6 SP)*
- [~] **P5-04** Emit notifications from lifecycle events (new request, approve/reject, pickup, return, cancel). *(3 SP)*
- [~] **P5-05** Frontend notification centre (bell, unread count, list, mark read). *(2 SP)*
- [ ] **P5-06** *(optional)* Web push adapter (FCM), SMS adapter stub. *(not built)*

**Build notes / deviations (2026-12-01):**
- Checklist: [docs/manual-tests/phase-5.md](docs/manual-tests/phase-5.md). A dev runs it, ticks it, then flips `[~]` → `[x]`. Needs Redis (`docker compose up -d`).
- **Entity:** `notifications` (type enum, title, body, `request_id`, `read_at`, per-row email state `pending/sent/failed/skipped` + attempts/error, unique `(user, dedupe_key)`). Created by `npm run db:setup`; **no migration file** (same as Phase 4).
- **API:** `GET /notifications?unread=&limit=&offset=` (returns `unread_count` too), `POST /notifications/:id/read`, `POST /notifications/read-all`. Own notifications only (other ids → 404).
- **Emission:** `notify()` in `services/notificationService.ts` records the row, then queues the email. It never throws and runs *after* the lifecycle transaction commits, so a notification problem can't undo an approval. Events: new request, approved, rejected, cancelled (to the other party), superseded, deposit paid, pickup/handover, return submitted, return confirmed, issue reported, dispute resolved (both), due soon, overdue (both), overdue reminders.
- **Queues (BullMQ, `src/queue/`):** `notification-email` (attempts `EMAIL_MAX_ATTEMPTS`=5, exponential backoff from `EMAIL_BACKOFF_SECONDS`, via the `EmailProvider` adapter; row marked `failed` when retries run out) and `reminders` (repeatable `sweep` job every `OVERDUE_SWEEP_MINUTES` + delayed one-off `due-soon-<id>` scheduled at pickup). **The Phase 4 `setInterval` is gone**: the sweep runs `markOverdueRequests()`, notifies the ids it returns, sends due-soon (within `DUE_SOON_HOURS`), daily overdue reminders (owner added from `OVERDUE_ESCALATION_DAYS`, max 14 days) and re-queues stale pending emails. Everything is idempotent through dedupe keys.
- **Worker:** `npm run worker` (`src/worker.ts`) is the standalone process. `EMBED_WORKER=true` (default outside production) runs it inside the API instead. `QUEUE_ENABLED=false` skips Redis: emails go inline without retries and a plain timer does the sweep.
- **Resilience:** API-side queue calls fail fast (1.5 s timeout). With Redis down, actions still succeed; unsent emails stay `pending` and the sweep re-queues them once Redis is back.
- **Frontend:** `NotificationBell` in the header (30 s polling + on window focus, unread badge, dropdown, mark read / mark all / unread-only) with a mock fixture and Demo-data badge per §7b. No dedicated notifications page.
- Not built: P5-06 (push/SMS), per-user email preferences/unsubscribe, deep links from a notification to its request (the dropdown links to the dashboard).

### Phase 6 — Trust & community  *(FR-F-1…4)*
- [~] **P6-01** Reviews: only participants of a `COMPLETED/RETURNED` request, one per direction (unique constraint), rating 1–5 validated. *(5 SP)*
- [~] **P6-02** Reputation formula (weighted rating + log-dampened completions + verification bonus), async recompute job, Redis cache, `GET /users/:id/reputation`; remove hard-coded `5.0` in UI. *(6 SP)*
- [~] **P6-03** Badges (verified + milestone). *(4 SP)*
- [~] **P6-04** Community groups: create/join, group announcements → notifications. *(6 SP)*
- [~] **P6-05** Frontend: review prompt after return, profile reputation/reviews, group pages. *(3 SP)*

**Build notes / deviations (2026-12-02):**
- Checklist: [docs/manual-tests/phase-6.md](docs/manual-tests/phase-6.md). A dev runs it, ticks it, then flips `[~]` → `[x]`.
- **Schema:** `npm run db:setup` (no migration file, as in Phases 4–5) adds `community_groups`, `group_members`, `group_announcements`, the unique index `UQ_reviews_request_reviewer`, the `review_received` / `group_announcement` notification types, and changes the `users.reputation_score` default from 5.00 to **4.00** (the neutral starting score). Existing rows keep their old value until `npm run reputation:recompute`.
- **Reviews:** allowed for either party once the request is `COMPLETED` or `RESOLVED_*` (donations complete at pickup, so they are reviewable). `RETURNED_PENDING_REVIEW` is deliberately excluded: the owner has not confirmed yet. Duplicate -> 409. `GET /users/:id/reviews` no longer returns the reviewer's full user record (it used to include the email); it returns `{total, items[{reviewer:{id,name}, resource_title…}]}` with `limit/offset`. New `GET /users/me/pending-reviews` drives the review prompt.
- **Reputation formula:** time-weighted mean of received ratings pulled toward 4.0 by 3 virtual reviews (365-day half-life) + `min(0.4, 0.2·log10(1+completed))` + verification bonus (0.05 email, 0.2 community), capped to 0–5, 2 decimals. Constants live at the top of `services/reputationService.ts`; these are assumptions, adjust freely.
- **Async + cache:** a `reputation` BullMQ queue (2 s debounce per user) recomputes after a review or when an exchange finishes (donation pickup, confirmed return, dispute resolution). With the queue off or Redis down it computes inline. `GET /users/:id/reputation` is public and cached in Redis for 5 min (`lib/cache.ts`, best effort). `GET /users/:id/reputation` returns the name, score, counts and badges only.
- **Badges** are computed on read (not stored), so changing a rule needs no backfill.
- **Groups:** open membership (no invites). Creating and joining need a verified email; reading the group list/detail is public (members-only announcements). Only the creator (owner) posts announcements and cannot leave. Posting notifies every other member (in-app + email through the existing queue). Names are unique case-insensitively. Not built: group delete/rename, member removal, moderation (Phase 7), group-scoped discovery.
- **Frontend:** dashboard shows the real reputation, badges and a "Leave a review" button on finished exchanges; new `/users/:id` (reputation + reviews), `/groups`, `/groups/:id`; "Groups" in the header; Discovery's owner name links to the profile and no longer shows a fake 5.0. Mock fixtures in `mocks/trust.ts`.
- Noted, not changed: lifecycle responses of `/requests/:id/*` still serialize both parties' full user rows (email, phone). Tighten in the Phase 8 security pass.

### Phase 7 — Admin & moderation  *(FR-G-1…4)*
- [~] **P7-01** Admin role gate on `/admin/*`; user list/search/suspend/verify (suspended users blocked at auth). *(5 SP)*
- [~] **P7-02** Resource moderation (hide/remove). *(3 SP)*
- [~] **P7-03** Reports (users/resources) + moderation queue + resolve. Existing dispute panel folded into the queue or kept alongside. *(5 SP)*
- [~] **P7-04** `GET /admin/analytics/summary` + dashboard UI (users, listings, exchanges, category mix, request-to-decision time). *(8 SP)*

**Build notes / deviations (2026-12-02):**
- Checklist: [docs/manual-tests/phase-7.md](docs/manual-tests/phase-7.md). A dev runs it, ticks it, then flips `[~]` → `[x]`.
- **Schema** (via `npm run db:setup`, no migration file): new `reports` and `audit_logs` tables, `resources.hidden_at` / `hidden_reason`, and the `moderation_notice` notification type.
- **Gate:** all admin routes live under `/admin/*` behind one `requireAuth + requireAdmin` router. The Phase 4 `GET /disputes` and `POST /disputes/:id/resolve` keep their paths (kept alongside, not folded into the report queue); the UI shows them under the "Disputes" tab.
- **Users:** `GET /admin/users?q&status&limit&offset`, `GET /admin/users/:id`, `POST …/suspend {reason}`, `…/unsuspend`, `…/verification {decision: approve|reject, note}`. Suspending revokes all refresh tokens and `requireAuth` rejects suspended users on every call. Admin accounts cannot be suspended and nobody can suspend themselves. Approving verification also triggers a reputation recompute (verification bonus). Suspension does **not** cancel the user's in-flight exchanges; their listings leave discovery (existing rule).
- **Listings:** *hide* keeps the row and history, removes it from discovery, blocks new requests and owner edits, rejects PENDING requests, and returns 404 to everyone except the owner and admins; exchanges already in flight continue. *Remove* is a soft delete and is refused (409) while an exchange is in flight (hide first). Owners and reporters get a `moderation_notice` (in-app + email) with the reason.
- **Reports:** any verified member can report a user or listing (reasons: spam, inappropriate, unsafe, scam, harassment, other; one open report per reporter+target via a partial unique index). Resolving requires a note and takes `outcome` (resolved/dismissed) + optional `action` (`hide_resource`, `remove_resource`, `suspend_user`, applied to the listing or its owner). The report is claimed atomically first; if the action is refused it is reopened so nothing is lost. The reporter is told it was reviewed (not what action was taken).
- **Analytics:** plain COUNT/AVG queries (users, listings by category/availability, exchanges by status, average hours from request to approval, completion rate, open reports/disputes). "Request-to-decision" covers approvals only because declines carry no timestamp. No caching; fine at current size.
- **Audit log:** every admin action writes `audit_logs` (`GET /admin/audit-log`), shown on the Overview page.
- **Frontend:** `/admin` is now a tabbed console (Overview, Users, Listings, Reports, Disputes); "Report this listing" in the Discovery detail panel and "Report this user" on `/users/:id`. Mock fixtures in `mocks/admin.ts`.
- Not built: bulk actions, appeal flow, report-reason analytics, deleting group content (groups have no moderation yet), admin management of other admins (role changes are SQL only).

### Phase 8 — Hardening & release
- [~] **P8-01** Redis cache for nearby search (geohash+radius+filter key, TTL, invalidation on listing change). *(6 SP)*
- [~] **P8-02** Security pass: authz audit of every route, validation sweep, rate limits on writes, helmet, secrets review. *(5 SP)*
- [ ] **P8-03** Full manual regression pass over every phase checklist, including the end-to-end journey (register→verify→list→discover→request→return→review) on desktop and mobile widths; manual latency spot-checks on nearby search; fix findings. *(4 SP)*
- [~] **P8-04** Docs: OpenAPI spec, README, ER diagram, runbook; error tracking (Sentry) on API + client. *(5 SP)*

**Build notes / deviations (2026-12-02):**
- Checklist: [docs/manual-tests/phase-8.md](docs/manual-tests/phase-8.md). P8-03 *is* the dev's regression pass, so it stays `[ ]` until a dev runs every phase checklist and the end-to-end journey at desktop and mobile widths.
- **P8-01 cache:** `services/discoveryCache.ts`. Key = generation + geohash-8 of the origin (~38 × 19 m) + radius + sorted filters + sort + page; TTL `DISCOVERY_CACHE_TTL_SECONDS` (60, 0 disables). The origin is **snapped to the cell centre for the query too** (max ~21 m shift), so cached and fresh answers are identical. Invalidation bumps `discovery:gen` on create/edit/pause/delete/photos, every request action, dispute resolution, hide/unhide/remove, suspend/unsuspend, verification decisions and owner renames. Owner reputation in results can be ≤ TTL stale. `X-Cache: HIT|MISS|BYPASS`; Redis down → BYPASS.
- **P8-02 security:** see [docs/security-audit.md](docs/security-audit.md). Two real leaks fixed: lifecycle action responses and chat messages exposed the other party's full user row (email, phone, address). helmet; body limit 100 kB except the 3 base64 image routes (12 MB); per-client read/write budgets (`RATE_LIMIT_*_PER_15MIN`, keyed by account when a token is sent) plus content limits (listings, requests, reviews, reports, groups, announcements, chat); JWT HS256 pinned; `TRUST_PROXY`; production boot guard (secret length, dev routes, rate limits, CORS, console email); `seed` refuses in production; `/uploads` hardened; graceful shutdown; `npm audit fix` (body-parser high, cross-spawn critical) and CI audit gate. Rate-limit counters are in memory per instance (accepted; Redis store later).
- **P8-04 docs + release:** `docs/openapi.yaml` (62 operations, checked against the route table), `docs/architecture.md` (components + mermaid ER), `docs/runbook.md`, README rewrite. **Schema management changed:** `src/migration/*-ReleaseBaseline.ts` generated from the entities (verified: runs on an empty DB, reverts, and a second `migration:generate` finds no changes); old migrations moved to `backend/legacy-migrations/` (not run). `npm run db:baseline` (`migration:run --fake`) adopts an existing `db:setup` database. Data source paths are now relative so `npm run build` + `node dist/index.js` / `dist/worker.js` / `db:migrate:prod` work; CI builds the backend.
- **Error tracking:** `lib/errorTracking.ts` (API + worker) and `frontend/src/lib/errorTracking.ts` load Sentry only when `SENTRY_DSN` / `VITE_SENTRY_DSN` is set (lazy import; separate frontend chunk). Events carry user id and request id only; bodies, cookies and auth headers stripped. Frontend adds an `ErrorBoundary` and reports API 5xx with the request id. Not exercised against a real Sentry project.
- Not built: Dockerfiles / hosting config (runbook describes plain Node deployment), metrics dashboard, Redis-backed rate-limit store, httpOnly refresh cookie.

---

## 7. Cross-cutting rules for all phases
- Every new endpoint: auth middleware → Zod validation → ownership/role check → service → controller; documented in OpenAPI once Phase 8 starts (add annotations as you go).
- Third-party calls only through adapters (`EmailProvider`, `ImageStorage`, `Geocoder`, `PushProvider`); each has a local/dev implementation.
- Schema changes only via migrations after P0-05.
- Update the phase's manual checklist in the same PR as the code change (see §7a).
- Exact coordinates and emails are never returned from public/discovery endpoints.

## 7a. Manual testing policy (replaces PRD §12)
- **No automated test suites** in v1 (no Jest, Supertest, Playwright, k6). PRD's ≥ 70 % coverage gate and success metric are dropped; the PRD "core-module coverage" metric is replaced by "all manual checklist items pass".
- **Who/when:** the dev who builds a task runs its checklist before ticking it; a second dev (or the owner) re-runs the phase checklist at phase end.
- **Where:** `docs/manual-tests/phase-N.md`, one file per phase, each item written as `Steps → Expected result → [ ] Pass`. Record date + tester in the changelog (§9).
- **Test data:** use the seeded accounts (`admin@creh.com`, `test@creh.com`) plus a second self-registered user for two-party flows.
- **Minimum checks per phase:**
  - P0: unauthenticated call to every mutating route → 401; user B cannot act on user A's request/resource.
  - P1: register, verify, login, refresh, logout, unverified user blocked from listing/requesting.
  - P2: create/edit/pause/delete listing, image upload visible via CDN URL, soft-deleted item hidden but history intact.
  - P3: each radius, category and availability filter, sort order, exact location not exposed.
  - P4: every legal transition works, every illegal transition is rejected, double-approval race, donation skips return.
  - P5: in-app + email notification per event, reminder fires (shorten due dates/intervals for testing), email failure retried.
  - P6: review allowed once per direction only after completion, reputation updates, group announcement delivery.
  - P7: non-admin blocked from `/admin/*`, suspend/hide/resolve flows, analytics numbers match DB counts.
  - P8: cache hit vs invalidation after listing change, full end-to-end journey, mobile layout.
- Verification evidence for AI agents: provide the exact curl/UI steps for the dev to run; never claim a task is "tested" without the dev's recorded result.

## 7b. Mock data fallback policy
- **Rule:** if a frontend data request fails (network error, 5xx, empty response during dev), the UI renders mock data instead of a blank/error page, and shows a visible **"Demo data"** badge/banner so devs and users can tell it is not real.
- **Location:** all mock fixtures live in `frontend/src/mocks/` (e.g. `resources.ts`, `requests.ts`, `notifications.ts`, `reviews.ts`, `adminAnalytics.ts`), typed with the same TypeScript types as the real API responses so they cannot drift silently.
- **Helper:** one shared `withMockFallback(fetcher, mock)` (or React Query `placeholderData`/`select` wrapper) used by every page; no ad-hoc inline mock arrays.
- **Scope:** new features in each phase ship with a matching mock fixture (e.g. Phase 5 notification centre must render with mock notifications when the API is down).
- **Mutations:** write actions (create, approve, pay…) do **not** pretend to succeed on failure; show the error toast. Only reads fall back.
- **Safety:** mocks are never returned by the backend, never contain real user data, and the "Demo data" state must be disabled or hidden in production builds unless `VITE_ENABLE_MOCK_FALLBACK=true`. Default: enabled in dev, enabled in demo builds.
- **Backend side:** `seed.ts` remains the source of sample data for local/demo databases; `/resources/seed` stays dev-only (P0-02).

## 8. Out of scope for v1 (do not build)
Automated test suites (see §7a), native apps, AI recommendations, QR handover, gamified leaderboards, multi-language UI, carbon dashboard, NGO/municipal integrations, emergency mode. *(In-app chat: see D-002.)*

## 9. Changelog
| Date | Phase/Task | Change | Verified by |
|---|---|---|---|
| 2026-11-17 | — | Initial audit and SPEC created from commit `58b8de5` | code review |
| 2026-11-18 | Phase 0 | P0-01…P0-10 built (auth middleware, services/routes split, Zod, env, migrations, roles, docker-compose + CI, pino, frontend api/store/mocks, README). Marked `[~]`. | AI-run: backend `tsc` clean; frontend `tsc -b` + `vite build` pass; 47/47 curl checks against a throwaway PostGIS DB (auth, validation, ownership, lifecycle, admin gating, no hash leak). **Dev sign-off of docs/manual-tests/phase-0.md still required.** |
| 2026-11-18 | Policy | Testing switched to manual (D-007, §7a); mock-data fallback adopted (D-008, §7b); tasks P0-07, P0-09, P3-05, P4-03, P8-03 adjusted | spec edit |
| 2026-11-24 | Phase 1 | P1-01…P1-07 built (identity schema + migration, email verification via EmailProvider, rotating refresh tokens + silent refresh, `/users/me` profile, home location with Geocoder adapter, community verification submission + badge, auth rate limits + password policy, verify-email and Settings pages). Marked `[~]`. | AI-run: backend `tsc` clean; frontend `tsc -b` and `vite build` pass, oxlint shows no warnings in touched files; curl checks against a throwaway PostGIS DB: migration up, weak-password rejection, 403 on listing/request while unverified then 201 after verify, wrong-code attempt lockout, resend 429 cooldown, refresh rotation + reuse revocation + logout revoke, profile PATCH/validation, pin location save + coordinate validation, 503 geocode without token, community_pending flow, suspended user 403 (token + login), login limiter 429 after repeated failures. **Not browser-tested** (new pages, silent refresh, map picker); **dev sign-off of docs/manual-tests/phase-1.md required.** |
| 2026-11-28 | Phase 2 | P2-01…P2-05 built (resource schema migration, CRUD + pause + soft delete, image storage adapter with Cloudinary signing + local fallback, shared create/edit form, dashboard actions, Discovery updated). Marked `[~]`. | AI-run: backend `tsc` clean; frontend `tsc -b` + `vite build` pass. Against a throwaway PostGIS container: Phase 2 migration up/down/up on legacy rows (category/radius/image mapping correct); curl checks for enum/radius validation (400), unverified create (403), stranger PATCH/DELETE/images (403), public GET without owner email, nearby honours pause/resume and owner radius, base64 image add/remove (file deleted), foreign-URL rejection, 5-photo cap, soft delete keeps request history and hides the item, pending request auto-declined, ACCEPTED request blocks delete (409). **Not browser-tested** (form modal, map pin, dashboard actions); Cloudinary path untested (no account); **dev sign-off of docs/manual-tests/phase-2.md required.** |
| 2026-11-30 | Phase 3 | P3-01…P3-05 built (geography migration + GiST, `/discovery/nearby` with validated radius/category/availability/sort/pagination, deterministic location obfuscation, discovery UI rewrite with home-location default, `seed:discovery` fixtures, phase-3 checklist). Marked `[~]`. | AI-run: backend `tsc` clean; frontend `tsc -b`, `vite build` pass, oxlint clean for touched files. Against a throwaway PostGIS container: migration up/down/up (column type `geography(Point,4326)`); curl checks on the fixtures: radius 500/1000/2000/5000 include and exclude the expected items (the 500 m-sharing-radius item, the paused item and the RESERVED item behave correctly), category list (comma form), availability combos, `sort=recent`, limit/offset pages with correct `total`, 400s for radius 3000, bad category, `UNAVAILABLE`, `limit=100`; returned pin differs from the DB point, is identical across calls, `distance_m` multiples of 50; anonymous `GET /resources/:id` obfuscated, owner gets exact, bad token still public; `EXPLAIN ANALYZE` with `enable_seqscan=off` on the 11-row test table uses `Index Scan using IDX_6d9de077c3d0e3dafe3f31207a` (8 ms; a large-table plan and 5 km latency are **not** measured). **Not run:** the borrower request-location reveal rule (PENDING vs ACCEPTED), browser testing of the Discovery UI, Mapbox. **Dev sign-off of docs/manual-tests/phase-3.md required.** |
| 2026-11-30 | Phase 4 | P4-01…P4-07 built (state machine table, dated requests, approve/reject/cancel/pickup/return endpoints, locked approval with supersede + unique occupying index, donation shortcut, overdue sweep, frontend dashboards/form, optional deposit per D-001). Marked `[~]`. | AI-run: backend `tsc` clean; frontend `tsc -b` + `vite build` pass. Scripted API run against a fresh PostGIS DB (43 checks, all pass): date validation (missing/past/reversed/over-limit), 403 for wrong party and 409 for wrong state on every action, **concurrent approval of two requests → exactly one 200 and one 409, loser SUPERSEDED, item RESERVED**, cancel frees the item, full loan flow with deposit (pickup blocked until paid), exact vs obfuscated location by status, no email leak, delete blocked mid-exchange, overdue sweep → OVERDUE → return → COMPLETED, dispute → admin resolve, donation request/pickup → COMPLETED, reject, 401 unauthenticated. **Not browser-tested** (dashboard actions, date form); **not run:** repeated race runs under load, `EXPLAIN` of the sweep. **Dev sign-off of docs/manual-tests/phase-4.md required.** |
| 2026-12-01 | Phase 5 | P5-01…P5-05 built (notifications entity + endpoints, BullMQ email queue with retry/backoff, repeatable reminder sweep + delayed due-soon job replacing the Phase 4 timer, lifecycle event emission, header notification centre). Marked `[~]`. | AI-run: backend `tsc` clean; frontend `tsc -b`, `vite build` pass, oxlint clean on touched files. Against the local PostGIS + Redis containers: full loan flow creates the expected notifications for the right recipient and each email goes `sent`; foreign `/read` → 404, anon → 401, `limit=500` → 400, read-all → unread 0; due-soon fires once; ACTIVE past due → OVERDUE with borrower+owner notices and the day-3 reminder for both, no duplicates on later sweeps; bad Resend key → 3 attempts with backoff then `failed`; **Redis stopped → request created in ~1 s, email stays `pending`, then `sent` after Redis returns (sweep re-queued 1)**. A first run exposed a hang when Redis was down (BullMQ `add` waits for the connection), fixed with a timeout. **Not browser-tested** (bell UI); **not run:** standalone `npm run worker`, `QUEUE_ENABLED=false`, real Resend delivery. **Dev sign-off of docs/manual-tests/phase-5.md required.** |
| 2026-12-02 | Phase 6 | P6-01…P6-05 built (review rules + unique index, reputation formula with async BullMQ recompute and Redis cache, computed badges, community groups with announcements, review prompt/profile/groups UI, backfill script). Marked `[~]`. | AI-run: backend `tsc` clean; frontend `tsc -b`, `vite build` pass. Against throwaway PostGIS + Redis containers: review before completion → 409, rating 9 → 400, non-party → 400, valid → 201, duplicate → 409, reverse-direction review → 201; reputation 4.36 / 4.11 after 5★ / 4★ reviews with `first_exchange` badge and `completed_exchanges` 1; review list has no email; `review_received` notification sent; pending-reviews empties after reviewing; groups: create 201, duplicate name any-case 409, double join idempotent, member post 403, owner post 201 + member notification, non-member list 403 / anonymous 401, owner leave 409, member leave 200, unknown group 404; Redis key `reputation:v2:1` written; backfill script ran. **Not run:** browser testing of the new pages/modal, Redis-down inline fallback, `QUEUE_ENABLED=false`, unverified-user group create (403), the 25-exchange and top-rated badges. **Dev sign-off of docs/manual-tests/phase-6.md required.** |
| 2026-12-02 | Phase 7 | P7-01…P7-04 built (admin router gate, user list/suspend/verification decisions, listing hide/restore/remove, reports + moderation queue, analytics summary, audit log, tabbed admin UI, report buttons). Marked `[~]`. | AI-run: backend `tsc` clean; frontend `tsc -b` + `vite build` pass. Against throwaway PostGIS + Redis containers: `/admin/*` → 401 anon / 403 member / 200 admin; user search + invalid filter 400; suspend: empty reason 400, self 400, success 200, suspended user 403 on API and login, duplicate 409, unsuspend restores login; verification reject-without-pending 409, approve 200, duplicate 409; hide: pending request → REJECTED, anonymous/member 404, owner/admin read, gone from discovery, owner edit 403, new request 404, duplicate hide 409, unhide restores; remove blocked by an approved exchange (409); reports: self 400, duplicate 409, unknown 404, bad reason 400, unverified 403, dismissed+action 400, closed re-resolve 409, refused action (exchange in progress / suspending self) leaves report OPEN, hide via report 200 with audit entries and reporter notification; analytics figures matched psql counts (3 users, 3 listings, request statuses); audit log newest first. **Not run:** browser testing of the admin console and report modals, suspending a user with in-flight exchanges, removal of an idle listing via UI, `state=deleted` listing. **Dev sign-off of docs/manual-tests/phase-7.md required.** |
| 2026-12-02 | Phase 8 | P8-01, P8-02, P8-04 built (Redis discovery cache with geohash keys + generation invalidation; security pass: helmet, body limits, per-client and content rate limits, JWT alg pinning, production guards, two email/phone leaks fixed, dependency fixes + CI audit; OpenAPI, architecture/ER, runbook, security audit, README; release baseline migration + compiled build; Sentry adapters). Marked `[~]`; P8-03 left `[ ]` for the dev regression pass. | AI-run: backend `tsc` + `npm run build` clean; frontend `tsc -b`, `vite build` pass, oxlint clean on new files. Against throwaway PostGIS + Redis: `X-Cache` MISS→HIT, same-cell point HIT, filter order shares a key, hide/unhide/edit/request actions invalidate (next call MISS with fresh data), Redis stopped → BYPASS in 73 ms; helmet headers present, no `X-Powered-By`; 200 kB body → 413 on normal routes, accepted on the image route; write budget 40 → 41st write 429 with RateLimit headers while another account is unaffected; 11th report/hour 429; lifecycle and chat responses contain no emails; production guard and seed refusal trigger; Phase 6 and Phase 7 API scripts re-run on a fresh DB with the same results as before (one apparent difference traced to a hard-coded id in the test script; 409 for removal during an exchange re-confirmed); baseline migration up/down/up on empty DBs, `migration:generate` → no changes, `--fake` adopts a `db:setup` DB; `node dist/index.js` serves health/discovery/openapi; all 61 router operations present in the OpenAPI file. **Not run:** browser/mobile regression and the end-to-end journey (P8-03), latency at scale, real Sentry delivery, standalone `dist/worker.js`. **Dev sign-off of docs/manual-tests/phase-8.md required.** |
| 2026-12-05 | Payments & lifecycle (post-v1) | Deposit moved from the borrower's request to the owner's listing (snapshot per request, client value ignored); `/requests/:id/pay` bypass removed; Razorpay deposits bound to the request with server-side amount, Razorpay-verified capture, webhook recovery, idempotency and real refunds with retry; timeouts (request expiry, unpaid and no-show cancellation, silent-return auto-complete); non-return claims and borrower-opened cases; two-sided disputes with evidence, response window and settlement offers; admin decisions as 0-100% splits (silence never auto-loses); manual owner payout queue; listing edit lock during exchanges; migration `DepositsPaymentsDisputes`; `docs/manual-tests/phase-9.md`. Not part of the original phase plan. | AI-run: backend `tsc` clean; frontend `tsc -b`, `vite build` pass and oxlint reports no errors (one pre-existing invalid byte in `DiscoveryPage.tsx` re-encoded so lint can read it). Against a scratch PostGIS DB with a **fake Razorpay client**: 79 service-level checks pass (snapshot, pay/verify binding, duplicate and late payments, pay-vs-cancel race, refunds incl. retry without double refund, expiry/no-show/auto-complete sweeps, disputes, settlement, admin split, payouts, edit lock) plus HTTP checks; migration up/down/up and `migration:generate` shows no drift. **Not run:** real Razorpay test keys or webhook delivery, browser testing of any new UI (deposit field, pay flow, case panel, admin tabs), the user's dev DB migration. **Deliberately not built:** reputation penalties for no-shows/non-returns, two-sided handover confirmation and condition photos, calendar-style booking, access-controlled evidence images (uploads are still public URLs), automatic payout to owners. **Dev sign-off of docs/manual-tests/phase-9.md required.** |
