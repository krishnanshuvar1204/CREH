# Phase 8 manual checklist: Hardening & release

Setup: `docker compose up -d`; in `backend/`: `npm run db:setup -- --reset && npm run seed && npm run dev`; in `frontend/`: `npm run dev`.
Helper: `redis-cli` is `docker exec creh-redis redis-cli`. Accounts: `admin@creh.com` / `admin`, `test@creh.com` / `test`, plus a self-registered user.

## P8-01 Discovery cache

### P8-01a Hit / miss / bypass
Steps: call `GET /api/discovery/nearby?lat=37.775&lng=-122.425&radius_m=5000` twice, then with `lat=37.77501` (same ~38 m cell), then with `category=tools,books` and `category=books,tools`; `redis-cli keys 'discovery*'`.
Expected: header `X-Cache: MISS` then `HIT`; the nearby point `HIT`; the two category orders share one key (second is `HIT`). Keys look like `discovery:g<N>:<geohash8>:5000:*:AVAILABLE:distance:20:0` and expire after `DISCOVERY_CACHE_TTL_SECONDS` (default 60).
Result: [ ] Pass  [ ] Fail   Tester/date:

### P8-01b Invalidation on listing change
Steps: warm the cache (`HIT`), then do each of these and repeat the search after each: create a listing; edit a title; pause; delete; add a photo; approve a request (item becomes RESERVED); admin hides/unhides; admin suspends the owner; owner renames themselves.
Expected: the first search after each change is `MISS` and shows the change; the next is `HIT`.
Result: [ ] Pass  [ ] Fail   Tester/date:

### P8-01c Redis down
Steps: `docker stop creh-redis`; search; `docker start creh-redis`; search twice.
Expected: with Redis stopped the search still returns results quickly with `X-Cache: BYPASS`; afterwards `MISS` then `HIT`.
Result: [ ] Pass  [ ] Fail   Tester/date:

## P8-02 Security pass (see docs/security-audit.md)

### P8-02a Headers and body limits
Steps: `curl -I http://localhost:5000/api/health`; send a 200 kB JSON body to `POST /api/users/me/verify-community`; send a 200 kB bio to `PATCH /api/users/me`.
Expected: `Content-Security-Policy`, `Strict-Transport-Security`, `X-Content-Type-Options: nosniff`, no `X-Powered-By`. The 200 kB note → `413 Request body too large`; the profile route accepts large bodies (returns the normal validation error for a 200 kB bio, not 413).
Result: [ ] Pass  [ ] Fail   Tester/date:

### P8-02b Rate limits
Steps: restart the API with `RATE_LIMIT_WRITES_PER_15MIN=40`; as `test` send 41 `POST /api/notifications/read-all`; then the same once as `admin`; as `test` file 11 reports.
Expected: responses carry `RateLimit` / `RateLimit-Policy` headers; the 41st write → `429`; admin is unaffected (counted per account); the 11th report in an hour → `429`; reads still work for `test`.
Result: [ ] Pass  [ ] Fail   Tester/date:

### P8-02c No private data in responses
Steps: as owner approve, pick up, and confirm return of a request; as borrower return; post and read chat messages. Search every response for `@`, `phone`, `address`, `password`.
Expected: the other party appears only as `{id, name, reputation, verification_status}`; chat senders as `{id, name, role}`. No emails or phones of other users anywhere.
Result: [ ] Pass  [ ] Fail   Tester/date:

### P8-02d Production guards
Steps: `NODE_ENV=production JWT_SECRET=short npm run dev`; `NODE_ENV=production npm run seed`.
Expected: the API refuses to start and lists every unsafe setting; seed refuses ("Refusing to seed demo accounts in production").
Result: [ ] Pass  [ ] Fail   Tester/date:

### P8-02e Dependency audit
Steps: `npm audit --omit=dev --audit-level=high` in `backend/` and `frontend/`.
Expected: exit code 0 in both (backend still lists 3 *moderate* glob/minimatch advisories, accepted in the audit doc).
Result: [ ] Pass  [ ] Fail   Tester/date:

## P8-03 Full regression and end-to-end journey

### P8-03a Earlier phase checklists
Steps: re-run `phase-0.md` … `phase-7.md` (critical paths at least: P0 auth/ownership, P1 verify + refresh, P2 listing CRUD, P3 radius/filter/privacy, P4 every transition + race, P5 notification + email, P6 reviews/reputation/groups, P7 admin gate + moderation). Note any item that changed because of Phase 8 (rate limits: set `RATE_LIMIT_ENABLED=false` for bulk runs).
Expected: all pass.
Result: [ ] Pass  [ ] Fail   Tester/date:

### P8-03b End-to-end journey (desktop 1440 px and mobile 375 px)
Steps: register a new user → enter the email code → set home location → list an item with 2 photos → (second browser, second user) discover it in the 1 km radius → request it for 2 days → owner approves → borrower sees the exact pickup spot → owner confirms pickup → borrower returns → owner confirms → both leave a review → check notifications (bell + email log) and both reputation pages → borrower reports the listing → admin resolves the report from the console.
Expected: every step works without a reload or console errors at both widths; no horizontal scrolling on mobile; demo badges never appear while the API is up.
Result: [ ] Pass  [ ] Fail   Tester/date:

### P8-03c Latency spot check
Steps: seed `npm run seed:discovery`; in the browser network panel (or `curl -w '%{time_total}'`) time 10 discovery searches at 5 km, first cold (`MISS`) then warm (`HIT`).
Expected: P95 under 300 ms cold on a dev laptop; warm hits clearly faster. Record the numbers in the changelog.
Result: [ ] Pass  [ ] Fail   Tester/date:

## P8-04 Docs, migrations, error tracking

### P8-04a Release migration
Steps: on an **empty** database: `npm run db:migrate`; `npm run seed`; `npm run migration:generate -- src/migration/Check`. On your existing `db:setup` database: `npm run db:baseline`, then `npm run db:migrate`.
Expected: the baseline creates all 14 tables; generate reports "No changes in database schema were found"; on the existing database baseline marks 1 migration and `db:migrate` says "No migrations are pending".
Result: [ ] Pass  [ ] Fail   Tester/date:

### P8-04b Production build
Steps: `cd backend && npm run build && npm run db:migrate:prod && node dist/index.js` (and `node dist/worker.js` with `EMBED_WORKER=false`).
Expected: the API starts from `dist/`; health, discovery, and `GET /api/openapi.yaml` return 200; the worker logs "Notification workers started".
Result: [ ] Pass  [ ] Fail   Tester/date:

### P8-04c OpenAPI
Steps: open `http://localhost:5000/api/openapi.yaml` in an OpenAPI viewer (e.g. editor.swagger.io → File → Import URL, or paste the file).
Expected: the spec loads without errors; every route in `routes/index.ts` is listed.
Result: [ ] Pass  [ ] Fail   Tester/date:

### P8-04d Error tracking
Steps: set `SENTRY_DSN` (backend) and `VITE_SENTRY_DSN` (frontend) to a test project; trigger a server error (e.g. stop Postgres and call `GET /api/users/me`) and a frontend render error (throw in a component temporarily).
Expected: both appear in Sentry tagged with the request id / user id, with no email, auth header or request body. Without a DSN nothing is sent and the app behaves the same; a render crash shows the "Something went wrong" page instead of a blank screen.
Result: [ ] Pass  [ ] Fail   Tester/date:
