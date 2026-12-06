# Deposits, payments and exchange lifecycle: what changed and how to run it

This covers the change that moved the deposit to the owner's listing and fixed the money and exchange-lifecycle problems. Commands run from `backend/` unless noted.

## 1. What changed

### The deposit design flaw
| Before | Now |
|---|---|
| The borrower typed the deposit into the request form and the API accepted it. | The **owner** sets "Refundable deposit (₹)" on a loan listing (`resources.security_deposit_amount`). |
| Resources had no deposit field. | The deposit is copied onto each request as a snapshot. A value sent by the client is ignored. |
| The owner could only approve or decline whatever the borrower typed. | The borrower sees the owner's amount read-only. Donations can't have a deposit. |
| The owner could edit a listing mid-exchange. | Type, location, duration and deposit are locked (409) while an exchange is in progress. |

### Money
- `POST /requests/:id/pay` is **removed**. It marked a deposit as paid without any payment.
- `POST /create-order` takes only `{ requestId }`. The amount comes from the request.
- `POST /verify-payment` checks the HMAC signature **and** asks Razorpay to confirm the payment, order and amount, then holds the deposit. Repeating it is safe.
- `POST /webhooks/razorpay` (signed with `RAZORPAY_WEBHOOK_SECRET`) recovers payments when the browser closes before confirming. It also records refund events.
- A new `payments` table holds each payment: `CREATED`, `CAPTURED` (held), `SETTLED` (decided), `RETURNED` or `FAILED`.
- **Refunds are real** (Razorpay API) and happen on cancel, confirmed return, timeouts and case outcomes. A failed refund is retried by the sweep and never issued twice. A payment that arrives after a cancellation is refunded in full.
- The owner's share of a decided case is **not paid automatically**. Admin > "Owner payouts" lists it, you pay the owner yourself, and then press "Mark as paid out".

### Exchange lifecycle
- New status `EXPIRED`. The sweep applies these timeouts (all configurable):
  - A PENDING request expires after 72 h.
  - An approved but unpaid request is cancelled after 48 h.
  - A paid but uncollected item (no-show) is cancelled and refunded after the pickup window.
  - Both parties are warned before that cancellation, and the owner can report a no-show sooner (optionally lowering the borrower's reputation). See [no-show-and-pickup-reminders.md](no-show-and-pickup-reminders.md).
  - A return the owner never reviews auto-completes and refunds the deposit: after 72 h when no deposit is held, but after 14 days (`OWNER_REVIEW_MAX_DAYS`, with reminders) when one is. See [high-risk-fixes.md](high-risk-fixes.md).
- The owner can **claim a non-return** once a loan is 3+ days overdue.
- The borrower can **report a problem** while holding the item.
- Cases are two-sided: reason and up to 3 photos from the opener, a response with photos from the other side (48 h window), and an optional settlement. A settlement is a proposal of what percent of the deposit goes to the owner, and the other side accepts it. An accepted split closes the case without an admin.
- The admin decides a **0-100% split** with a note, and only after the response window. Silence never auto-loses.
- Every admin decision and payout mark is audit-logged.

### Where the code is
| Area | Files |
|---|---|
| Schema | `entity/Payment.ts` (new), `Resource.ts`, `Request.ts`, `Dispute.ts`, `Notification.ts`, migration `1796486430654-DepositsPaymentsDisputes.ts` |
| Services | `paymentService.ts`, `disputeService.ts`, `lifecycleService.ts`, `requestCore.ts` (all new), `requestService.ts`, `requestStateMachine.ts`, `resourceService.ts`, `discoveryService.ts`, `reminderService.ts` |
| API | `controllers/PaymentController.ts`, `RequestController.ts`, `routes/index.ts`, `schemas/index.ts`, `index.ts` (webhook with raw body), `lib/razorpay.ts` |
| Frontend | `ResourceFormModal.tsx` (deposit field), `DiscoveryPage.tsx`, `DashboardPage.tsx`, `AdminDashboard.tsx` (Open/Resolved/Owner payouts), `DisputeModal.tsx` and `DisputePanel.tsx` (new), `lib/money.ts`, `types.ts`, `mocks/fixtures.ts` |
| Docs | `docs/openapi.yaml`, `docs/runbook.md`, `docs/manual-tests/phase-9.md`, `SPEC.md` changelog |

## 2. Configuration

`backend/.env` (see `.env.example`):
```
RAZORPAY_KEY_ID=rzp_test_...
RAZORPAY_KEY_SECRET=...
RAZORPAY_WEBHOOK_SECRET=...      # only needed if you use the webhook
# optional, defaults shown; fractions allowed (0.01 h is about 36 s, handy for testing)
REQUEST_EXPIRY_HOURS=72  PAYMENT_WINDOW_HOURS=48  NO_SHOW_GRACE_HOURS=48  APPROVED_PICKUP_DAYS=7
OWNER_REVIEW_WINDOW_HOURS=72  NON_RETURN_CLAIM_DAYS=3  DISPUTE_RESPONSE_HOURS=48
```
`frontend/.env`: `VITE_RAZORPAY_KEY_ID=` (the same key id). Without keys, everything works except paying a deposit (503).

## 3. Running it: pick your situation

First find out how your database was built:
```bash
docker exec creh-db psql -U postgres -d creh -c "select name from migrations"
```
- Lists `ReleaseBaseline...` and no `DepositsPaymentsDisputes...` → **Situation B** (built with migrations, needs the new one).
- Error `relation "migrations" does not exist` → built with `db:setup`, so **Situation C**.
- Lists both → already up to date.

Start services first: `docker compose up -d` (Postgres + Redis) from the repo root.

### Situation A: brand-new database, using migrations (recommended)
```bash
npm install
npm run db:migrate        # runs ReleaseBaseline, then DepositsPaymentsDisputes
npm run seed              # admin/test users, sample items (camera ₹500, drill ₹100 deposits)
npm run dev
```
Then `cd ../frontend && npm install && npm run dev`.

### Situation A2: brand-new database, **no migrations** (local shortcut)
`db:setup` builds the whole schema straight from the entities. Then tell the migration history that it's already applied, or later `db:migrate` will try to create tables that exist:
```bash
npm run db:setup          # creates every table, including payments
npm run db:baseline       # marks ReleaseBaseline AND DepositsPaymentsDisputes as applied (does not run them)
npm run seed
npm run dev
```
To wipe and start over: `npm run db:setup -- --reset` (**destroys all data**), then `db:baseline` again.
Don't use `db:baseline` on a database whose schema is still the old one. It skips the new migration and the app will break.

### Situation B: existing database, built with migrations
```bash
npm run db:migrate        # applies only DepositsPaymentsDisputes
npm run dev
```
- Existing data is kept. Old requests keep their old deposit amount.
- Existing listings have **no deposit** until their owners edit them and set one.
- Existing disputes are kept and get kind `OTHER`.
- To undo: `npm run migration:revert`. This drops the `payments` table and the new columns, and leaves the added enum values in place.

### Situation C: existing database, built with `db:setup` (no migrations table)
Bring the schema up to date, then record the migrations as applied:
```bash
npm run db:setup          # adds the new table and columns to the existing database; no --reset, so data stays
npm run db:baseline       # records both migrations as applied
npm run dev
```
Back up first if the data matters (`docker exec creh-db pg_dump -U postgres creh > backup.sql`).

### Production
```bash
npm ci && npm run build
npm run db:migrate:prod   # compiled build; never use db:setup in production
```
Set `RAZORPAY_*` live keys and add the webhook URL `https://<api>/api/webhooks/razorpay` with events `payment.authorized`, `payment.captured`, `order.paid`, `refund.created`, `refund.processed`.

## 4. Check it worked
```bash
npm run migration:generate -- src/migration/Drift
# expect: "No changes in database schema were found" (if it writes a file, delete it and tell us what differed)
docker exec creh-db psql -U postgres -d creh -c "\d payments"
```
Then follow `docs/manual-tests/phase-9.md`. For Razorpay test mode, use card `4111 1111 1111 1111` with any future expiry, CVV and OTP.

## 5. What was and wasn't verified
Checked on a scratch PostGIS database: all four situations above (A, A2, B, C), a migration up/down/up cycle, `migration:generate` reporting no drift after each, the seed, and 79 service-level checks with a fake Razorpay client. The backend and frontend type-check and build.

**Not run:** real Razorpay test keys or webhooks, any of the new screens in a browser, and your own dev database.

**Not built:**
- Reputation penalties for non-returns. (No-show penalties exist now, owner opt-in only: see no-show-and-pickup-reminders.md.)
- Condition photos. (Two-sided handover confirmation now exists: see handover-confirmation.md.)
- A late claim by the owner after an auto-cancel (needs a delayed refund).
- Calendar-style booking.
- Private evidence images (uploads are still public URLs).
- Automatic owner payouts.
