# CREH runbook

Readers: whoever deploys and operates CREH. Architecture: [architecture.md](architecture.md).

## 1. Deploying

### Prerequisites
- PostgreSQL 16 with PostGIS 3.4 (the migration runs `CREATE EXTENSION IF NOT EXISTS postgis`; the DB user needs permission, or create the extension beforehand).
- Redis 7 (no persistence required; see §4).
- Node 22.

### Backend environment (production)
The API refuses to start in production (`NODE_ENV=production`) when:
- `JWT_SECRET` is under 32 characters;
- `ENABLE_DEV_ROUTES` is on, or `RATE_LIMIT_ENABLED` is off;
- `CORS_ORIGIN` is `*` or a localhost origin;
- `EMAIL_PROVIDER=console`.

Required or strongly recommended:

| Variable | Notes |
|---|---|
| `NODE_ENV=production` | Enables the safety checks above, JSON logs, worker not embedded by default |
| `JWT_SECRET` | 48+ random bytes: `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`. Rotating it signs everyone out and moves every listing's public pin (harmless). |
| `DB_*` | Database connection |
| `REDIS_URL` | e.g. `redis://redis:6379` |
| `CORS_ORIGIN` | Exact site origin(s), comma separated |
| `APP_URL` | Link in emails (defaults to the first CORS origin) |
| `EMAIL_PROVIDER=gmail`, `GMAIL_USER`, `GMAIL_APP_PASSWORD`, `EMAIL_FROM` | Gmail SMTP credentials (or another SMTP-backed provider) |
| `TRUST_PROXY` | Number of proxies in front (1 behind a single load balancer). Wrong values break per-IP rate limits. |
| `SENTRY_DSN`, `RELEASE` | Optional error tracking |
| `CLOUDINARY_*` | Optional; without it photos go to local `backend/uploads/` (needs a persistent volume, and only works with one API instance) |
| `MAPBOX_ACCESS_TOKEN` | Optional server-side geocoding |
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` | Deposits (INR). Without them paying a deposit returns 503; everything else works. Use live keys only in production. |
| `RAZORPAY_WEBHOOK_SECRET` | Dashboard > Webhooks: URL `https://<api>/api/webhooks/razorpay`, events `payment.authorized`, `payment.captured`, `order.paid`, `refund.created`, `refund.processed`. Recovers payments when the browser closes before confirming. |
| `REQUEST_EXPIRY_HOURS` (72), `PAYMENT_WINDOW_HOURS` (48), `NO_SHOW_GRACE_HOURS` (48), `APPROVED_PICKUP_DAYS` (7), `PICKUP_WARN_HOURS` (24), `NO_SHOW_REPORT_AFTER_HOURS` (24), `PICKUP_CONFIRM_WINDOW_HOURS` (24), `OWNER_REVIEW_WINDOW_HOURS` (72), `OWNER_REVIEW_MAX_DAYS` (14), `DISPUTE_LOSS_PENALTY` (0.3), `DISPUTE_LOSS_PENALTY_CAP` (1), `REPUTATION_MAX_PER_COUNTERPARTY` (2), `REVIEW_REVEAL_DAYS` (14), `NON_RETURN_CLAIM_DAYS` (3), `DISPUTE_RESPONSE_HOURS` (48) | Exchange timeouts, enforced by the reminder sweep. Fractions are allowed (handy for testing). |

### Deposits, refunds and payouts
- The owner sets the deposit on the listing; it is copied onto each request. The borrower pays it into the platform's Razorpay account and it is **held**.
- Refunds (cancel, confirmed return, timeouts, admin/settlement outcome) are issued through the Razorpay API and retried by the sweep if they fail (`payments.refund_error`).
- The owner's share of a decided case is **not paid automatically**. Admin > Owner payouts lists what is due; pay the owner by bank/UPI and press "Mark as paid out".
- Money that arrives when it cannot be held (a payment racing a cancellation) is refunded in full and recorded as `RETURNED`.

Frontend build-time variables: `VITE_API_URL`, `VITE_MAPBOX_TOKEN`, `VITE_SENTRY_DSN` (optional), `VITE_RELEASE`. Leave `VITE_ENABLE_MOCK_FALLBACK` unset in production.

### Release steps
```bash
# backend
cd backend && npm ci && npm run build
npm run db:migrate:prod          # applies pending migrations (first time: the ReleaseBaseline)
node dist/index.js               # API (one or more instances)
node dist/worker.js              # worker (one instance), with EMBED_WORKER=false on the API

# frontend
cd frontend && npm ci && npm run build   # serve dist/ as static files; route all paths to index.html
```
Never run `npm run seed` in production (it refuses unless `ALLOW_SEED=true`: the demo accounts have public passwords). Create the first admin by registering normally, then `UPDATE users SET role='admin' WHERE email='…';`.

### Moving an existing `db:setup` database to migrations
If the database was built with `npm run db:setup` at the current schema: `npm run db:baseline` (records the baseline as applied without running it). Then use `db:migrate` from then on. Verify first with `npm run migration:generate -- src/migration/Check`: it must say "No changes".

### Rollback
`npm run migration:revert` (ts) or `npx typeorm migration:revert -d dist/data-source.js` undoes the last migration. Reverting the baseline drops every table: never in production. Roll application code back by redeploying the previous build; migrations must stay backward compatible for one release (add columns nullable, backfill, then tighten).

## 2. Health and monitoring
- `GET /api/health` → `200 {"status":"ok","db":"up"}`, `503` when Postgres is unreachable. Use it for load-balancer checks.
- Logs: pino JSON on stdout. Every line carries `req.id`; clients receive the same value in `x-request-id`, so a user-reported error can be traced. Authorization headers and passwords are redacted.
- Errors: unhandled API/worker errors go to Sentry when `SENTRY_DSN` is set (user id only, no email, no bodies). The browser app reports render crashes and 5xx responses with the request id.
- Things worth alerting on:
  - `"Email job failed"` with `willRetry:false` (email permanently failed);
  - `"Could not enqueue email"` (Redis down);
  - `"Reminder job failed"` (or `"Reminder sweep failed"` when running without the queue);
  - a steady stream of `429`s from one client.
  - SQL: `select count(*) from notifications where email_status='pending' and created_at < now() - interval '15 minutes'` should be 0.

## 3. Common operations

| Task | How |
|---|---|
| Suspend a user | Admin console → Users, or `POST /api/admin/users/:id/suspend {reason}`. Sessions are revoked immediately. |
| Hide/remove a listing | Admin console → Listings. Remove is refused while an exchange is in progress; hide first. |
| Promote an admin | SQL: `UPDATE users SET role='admin' WHERE id=…;` (no UI on purpose). |
| Recompute reputation after a formula change | `npm run reputation:recompute` (ts) |
| Clear the discovery cache | `redis-cli INCR discovery:gen` (all cached pages become stale immediately) or set `DISCOVERY_CACHE_TTL_SECONDS=0` and restart. |
| Re-send stuck emails | Nothing to do: the sweep re-queues `pending` emails older than 2 min. For `failed` rows: `UPDATE notifications SET email_status='pending' WHERE email_status='failed' AND …;` |
| Who did what (admin) | `GET /api/admin/audit-log` or the Overview page |
| Rate limits too tight for an event | Raise `RATE_LIMIT_WRITES_PER_15MIN` / `READS` and restart. Counters are in memory per API instance, so N instances allow up to N× the budget. |

## 4. Failure modes

| Failure | Effect | Action |
|---|---|---|
| **Redis down** | Actions keep working (~1.5 s slower on the first queue call). Emails stay `pending`, discovery and reputation run uncached (`X-Cache: BYPASS`), the reminder sweep pauses. | Restore Redis; the sweep re-queues pending emails automatically. |
| **Postgres down** | API returns 500/503; health 503. | Restore the DB. No queued work is lost (jobs reference rows by id). |
| **Worker stopped** | No emails, no overdue flagging, no reputation updates (in-app notifications still appear). | Start `node dist/worker.js`. Everything catches up on the next sweep. |
| **Email provider failing** | Retries with exponential backoff (`EMAIL_MAX_ATTEMPTS`, `EMAIL_BACKOFF_SECONDS`), then `failed`. | Fix the key/domain, then reset `failed` rows to `pending` (see §3). |
| **JWT secret leaked** | Anyone can mint tokens. | Rotate `JWT_SECRET` and restart all API instances (all users sign in again). Also revoke refresh tokens: `UPDATE refresh_tokens SET revoked_at=now() WHERE revoked_at IS NULL;` |
| **Abusive account** | Spam, reports, harassment. | Suspend from the admin console; review `reports` for the user (`target_user_id`). |

## 5. Backups
- Postgres: daily `pg_dump -Fc` (with PostGIS) plus point-in-time recovery if available. Test a restore before launch: restore into an empty database, then run `npm run migration:generate -- src/migration/Check`, which must report "No changes".
- Redis: no backup needed.
- `backend/uploads/` (local image provider only): back up with the database, or use Cloudinary.
