# Security audit (P8-02, 2026-12-02)

Scope: every route in `backend/src/routes/index.ts`, the middleware chain, configuration and dependencies. Method: code review of each route's middleware + service checks, then scripted calls against a throwaway database (see SPEC §9).

## Global controls

| Control | Where | Notes |
|---|---|---|
| Security headers | `helmet` in `index.ts` | CSP `default-src 'none'` (API returns JSON/images only), HSTS, `nosniff`, frame-ancestors none, `x-powered-by` off. CORP `cross-origin` so the SPA can show `/uploads` images. |
| CORS | `cors({ origin: CORS_ORIGIN })` | Exact origins; production refuses `*` and localhost. |
| Body size | `index.ts` | 100 kB everywhere; 12 MB only on `PATCH /users/me`, `POST /resources/:id/images`, `POST /requests/:id/messages` (base64 images, each capped at 8 MB and PNG/JPEG/WebP/GIF by `imageStorage`). Oversize → 413. |
| Rate limits | `middleware/rateLimit.ts` | Per client (account id when a valid token is sent, else IP): reads 3000 / writes 300 per 15 min. Tighter: login 10 failures/15 min, register 10/h, verify 20/15 min, refresh 60/15 min, listings 20/h, requests 30/h, reviews 30/h, reports 10/h, groups 5/h, announcements 10/h, chat 30/min. In-memory per instance (see Residual risks). |
| Auth | `requireAuth` | HS256 JWT, algorithm pinned, 15 min; user re-loaded on every call so suspension/deletion takes effect immediately. Refresh tokens: opaque, SHA-256 hashed, single use, reuse revokes the family. |
| Validation | Zod `validate()` on every body/query/params | Unknown keys are stripped (no mass assignment). All raw SQL uses bind parameters; `ILIKE` input is escaped. |
| Errors | `errorHandler` | No stack traces or SQL in responses; 500s logged with request id and sent to Sentry (user id only). |
| Logging | pino `redact` | Authorization, cookies, passwords and hashes redacted. |
| Production config guard | `config/env.ts` | Refuses to boot with a short JWT secret, dev routes, disabled rate limits, open CORS, or console email. `seed` refuses in production. |
| Static files | `/uploads` | Random UUID names, no directory index, dotfiles denied, served with `nosniff`. |

## Route table

Legend: **Auth** = `requireAuth` (A), `optionalAuth` (opt), none (–). **Gate** = extra middleware. **Service check** = rule enforced in the service.

| Route | Auth | Gate | Validation | Service check |
|---|---|---|---|---|
| `POST /auth/register` | – | registerLimiter | body | unique email; password policy |
| `POST /auth/login` | – | loginLimiter | body | suspended/deleted → 403/401 |
| `POST /auth/refresh` | – | refreshLimiter | body | rotation + reuse detection; suspended → 403 |
| `POST /auth/logout` | – | – | body | idempotent |
| `POST /auth/verify`, `/verify/resend` | A | verifyLimiter | body | attempts, TTL, cooldown |
| `GET /discovery/nearby` | – | – | query | obfuscated pins; excludes paused, hidden, deleted, suspended owners |
| `GET /resources/options` | – | – | – | static |
| `POST /resources` | A | verified, listingCreateLimiter | body | owner = caller |
| `GET /resources/:id` | opt | – | params | exact location owner only; hidden → 404 except owner/admin |
| `PATCH /resources/:id` | A | verified | params, body | owner only; hidden → 403; pause only when idle |
| `DELETE /resources/:id` | A | – | params | owner only; 409 during an exchange |
| `POST /resources/:id/images/sign`, `POST …/images` | A | verified | params, body | owner only; not hidden; ≤5 photos; URL must be our storage |
| `DELETE /resources/:id/images` | A | – | params, body | owner only |
| `POST /resources/seed` | A | **only when `ENABLE_DEV_ROUTES`** (off in production) | body | – |
| `GET/PATCH /users/me`, `PUT /users/me/location`, `POST /users/me/verify-community` | A | – | body | self only |
| `GET /users/me/resources`, `/users/me/requests`, `/users/me/pending-reviews` | A | – | – | self only; counterparties public profile only |
| `POST /requests` | A | verified, requestCreateLimiter | body | not own item; item visible + AVAILABLE; date rules; no duplicate pending |
| `POST /requests/:id/{approve,reject,cancel,pickup,pay,return,review-return}` | A | – | params (+body) | party check + state machine (403 wrong party, 409 wrong state); row locks; **responses now public-profile only** |
| `GET/POST /requests/:id/messages` | A | chatLimiter (POST) | params, body | parties; admin only when disputed; **sender now `{id,name,role}` only** |
| `GET /notifications`, `POST …/read-all`, `POST …/:id/read` | A | – | query/params | own rows only (others → 404) |
| `POST /reviews` | A | reviewLimiter | body | parties of a finished exchange; once per direction (unique index) |
| `GET /users/:id/reviews`, `/users/:id/reputation` | – | – | params, query | public fields only (`{id,name}`) |
| `GET /groups`, `GET /groups/:id` | opt | – | query/params | public metadata |
| `POST /groups` | A | verified, groupCreateLimiter | body | unique name |
| `POST /groups/:id/join` | A | verified | params | idempotent |
| `POST /groups/:id/leave` | A | – | params | owner cannot leave |
| `GET /groups/:id/announcements` | A | – | params, query | members only |
| `POST /groups/:id/announcements` | A | announcementLimiter | params, body | group owner only |
| `POST /reports` | A | verified, reportLimiter | body | target exists; not self; one open per target |
| `/admin/*` (13 routes) | A | **`requireAdmin` on the whole sub-router** | all | no self-suspend, admins cannot be suspended; every action audited |
| `GET /disputes`, `POST /disputes/:id/resolve` | A | requireAdmin | params, body | state checks |
| `GET /api/health`, `GET /api/openapi.yaml` | – | – | – | no data |

## Findings fixed in this pass

| # | Severity | Finding | Fix |
|---|---|---|---|
| S-1 | High | Lifecycle responses (`/requests/:id/approve`, `pickup`, `return`, `review-return`, `pay`…) returned both parties' full user rows: email, phone, address, bio, verification note. | All go through `toViewerRequest()` (same view as `/users/me/requests`: public profiles, location rule). |
| S-2 | High | Chat `GET/POST /requests/:id/messages` returned the sender's full user row (email, phone…). | Sender reduced to `{id, name, role}`. |
| S-3 | Medium | No security headers; `x-powered-by` exposed. | `helmet` + header disabled. |
| S-4 | Medium | 12 MB JSON body accepted on every route. | 100 kB default; 12 MB only on the 3 image routes. |
| S-5 | Medium | No rate limits on writes (only auth). | Per-client read/write budgets + content-specific limits. |
| S-6 | Medium | JWT algorithm not pinned. | `HS256` on sign and verify. |
| S-7 | Medium | Production could start with weak/dev settings; `seed` could create public-password accounts in production. | Boot-time guard; seed refuses in production. |
| S-8 | High (deps) | `body-parser` DoS (GHSA-27r3-jxmh-p828), `cross-spawn` (critical, dev tooling). | `npm audit fix`; CI now fails on high/critical advisories in production dependencies. |
| S-9 | Low | `/uploads` served with directory index and default caching. | `index: false`, dotfiles denied, immutable caching (names are random). |

## Residual risks (accepted or deferred)

| Risk | Why accepted / plan |
|---|---|
| Rate-limit counters are in memory per API instance. | With N instances a client gets up to N× the budget. Acceptable for launch scale; switch to a Redis store (`rate-limit-redis`) when running several instances. |
| Access and refresh tokens are stored in `localStorage`. | XSS would expose them. The SPA has no `dangerouslySetInnerHTML`, and React escapes output. Moving the refresh token to an httpOnly cookie needs CSRF handling; planned post-launch. |
| `glob`/`minimatch` moderate advisories (3). | Pulled in by TypeORM's CLI/entity loader and Sentry's bundler plugin, with no user input reaching them; the fix requires a forced major upgrade. Re-check on the next TypeORM release. |
| Chat photos and avatars on local disk are public to anyone with the URL. | URLs are random UUIDs and only shown to the parties. Use Cloudinary private/authenticated delivery if this becomes sensitive. |
| Admins can read all chats once an exchange is disputed. | Required for dispute handling; every admin action is audited. |
| No CAPTCHA on register. | Register is rate limited and email verification is required before any content can be created. |
| Discovery cache can show an owner's reputation score up to 60 s stale. | Cosmetic. |
