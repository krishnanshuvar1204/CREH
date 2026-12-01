# Phase 5 manual checklist: Notifications

Setup: `docker compose up -d` (Postgres + **Redis**), then in `backend/`: `npm run db:setup && npm run seed && npm run dev` (the API runs the worker too while `EMBED_WORKER=true`); in `frontend/`: `npm run dev`.
For fast reminder checks set `OVERDUE_SWEEP_MINUTES=1` in `backend/.env`. Emails print in the API log (`EMAIL_PROVIDER=console`).
Accounts: owner and borrower as in phase 4 (`admin@creh.com` / `test@creh.com`, both verified). Helper SQL: `docker exec creh-db psql -U postgres -d creh -c "..."`.

### P5-01a Schema
Steps: `npm run db:setup`; `\d notifications`.
Expected: columns incl. `user_id, type, title, body, request_id, dedupe_key, read_at, email_status, email_attempts, email_error`; unique index `UQ_notifications_dedupe` (partial); partial indexes for unread and pending emails.
Result: [ ] Pass  [ ] Fail   Tester/date:

### P5-01b List / read / read-all, own data only
Steps: as borrower `GET /notifications`, `GET /notifications?unread=true`, `?limit=500`; `POST /notifications/:id/read` on your own and on the other user's id; `POST /notifications/read-all`; call without a token.
Expected: `{items,total,unread_count,limit,offset}` newest first; `?unread=true` only unread; `limit=500` -> `400`; the other user's id -> `404`; read sets `read_at`; read-all sets all, `unread_count` 0; no token -> `401`. Items never include `email_error` or `dedupe_key`.
Result: [ ] Pass  [ ] Fail   Tester/date:

### P5-04a Lifecycle events create notifications
Steps: borrower requests an item -> owner approves -> owner confirms pickup -> borrower returns -> owner confirms. Repeat with: reject; borrower cancel; owner cancel of an approved request; two pending requests where one is approved; a donation pickup; a deposit request paid by the borrower; a reported issue + admin dispute resolution.
Expected (recipient): new request (owner); approved / rejected / pickup / return confirmed / issue reported (borrower); cancelled (the *other* party); item went to someone else (each superseded borrower); deposit paid + return submitted (owner); dispute resolved (both). The acting user never notifies themselves.
Result: [ ] Pass  [ ] Fail   Tester/date:

### P5-02a Email delivery through the queue
Steps: trigger any event above and watch the API log.
Expected: an `EMAIL (console provider)` block for the recipient; `select email_status,email_attempts from notifications` -> `sent, 1`.
Result: [ ] Pass  [ ] Fail   Tester/date:

### P5-02b Retry with backoff, then FAILED
Steps: restart the API with `EMAIL_PROVIDER=resend RESEND_API_KEY=bad EMAIL_MAX_ATTEMPTS=3 EMAIL_BACKOFF_SECONDS=1`; trigger an event.
Expected: log shows `Email job failed` 3 times with growing gaps; row ends `email_status=failed, email_attempts=3`, `email_error` filled. The in-app notification is still visible and the lifecycle action itself succeeded.
Result: [ ] Pass  [ ] Fail   Tester/date:

### P5-02c Redis outage does not break actions
Steps: `docker stop creh-redis`; create / approve a request through the UI or curl (should answer within ~2 s); `docker start creh-redis`; wait one sweep interval.
Expected: actions succeed; the notification exists with `email_status=pending`; after Redis is back and a sweep runs (`requeuedEmails: 1` in the log) it becomes `sent`.
Result: [ ] Pass  [ ] Fail   Tester/date:

### P5-02d Separate worker process
Steps: set `EMBED_WORKER=false`, run `npm run dev` and, in another terminal, `npm run worker`; trigger an event.
Expected: the API log has no worker output; the worker terminal sends the email. Stopping the worker with Ctrl+C exits cleanly.
Result: [ ] Pass  [ ] Fail   Tester/date:

### P5-03a Due-soon reminder
Steps: get a loan to `ACTIVE`; `update requests set due_date = now() + interval '10 hours' where id = ID;`; wait one sweep.
Expected: one `due_soon` notification (+ email) for the borrower. More sweeps add no duplicates. (Also, pickup schedules a delayed job; with a due date inside `DUE_SOON_HOURS` it fires immediately and is deduplicated against the sweep.)
Result: [ ] Pass  [ ] Fail   Tester/date:

### P5-03b Overdue flagging and escalation
Steps: `update requests set due_date = now() - interval '3 days' where id = ID;` wait one or two sweeps; then return the item as the borrower.
Expected: status `OVERDUE`; `overdue` notifications to borrower and owner; a `overdue_reminder` for the borrower, and for the owner too from `OVERDUE_ESCALATION_DAYS` (3) days. Re-running sweeps does not duplicate (dedupe keys `overdue_reminder:ID:dN:...`). After the return, no further reminders.
Result: [ ] Pass  [ ] Fail   Tester/date:

### P5-05a Notification centre (UI)
Steps: sign in as the owner, have the borrower send a request; open the app.
Expected: the bell shows an unread count within 30 s (or on window focus); the dropdown lists the notification newest first; clicking it marks it read and decreases the count; "Mark all read" clears the count; "Unread only" filters; Escape / outside click closes it; works at phone width; signed-out users see no bell.
Result: [ ] Pass  [ ] Fail   Tester/date:

### P5-05b Demo data fallback
Steps: stop the API while signed in; reload.
Expected: the bell dropdown shows 3 sample notifications with a "Demo data" badge; "Mark all read" is disabled while demo data is shown.
Result: [ ] Pass  [ ] Fail   Tester/date:
