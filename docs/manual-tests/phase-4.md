# Phase 4 manual checklist: Request & exchange lifecycle

Setup: `docker compose up -d`, then in `backend/`: `npm run db:setup && npm run seed && npm run dev`; in `frontend/`: `npm run dev`.
Accounts: owner = `admin@creh.com` / `admin` (owns item 1 "Professional DSLR Camera", a LOAN with a 5-day limit, and item 3 "Folding Tables", a DONATION). Borrowers = `test@creh.com` / `test` and a second self-registered user, **verified** (console email code, or `update users set verification_status='email_verified' where email='...'`).
Curl examples use `B=http://localhost:5000/api`, `-H "Authorization: Bearer $TOKEN"` and `-H "content-type: application/json"`. Dates are `YYYY-MM-DD`.

State table: `backend/src/services/requestStateMachine.ts`. Statuses: `PENDING, APPROVED, REJECTED, CANCELLED, SUPERSEDED, ACTIVE, OVERDUE, RETURNED_PENDING_REVIEW, COMPLETED, DISPUTED, RESOLVED_REFUNDED, RESOLVED_PAID_TO_OWNER`.

### P4-01a Schema
Steps: `npm run db:setup`; in psql `\d requests`.
Expected: columns `owner_id, requested_start, requested_end, due_date, approved_at, picked_up_at, returned_at`; indexes `IDX_requests_due_active` (partial, `status = 'ACTIVE'`) and `UQ_requests_one_occupying_per_resource` (unique, partial); status enum includes the 12 values above.
Result: [ ] Pass  [ ] Fail   Tester/date:

### P4-02a Create with dates
Steps: as the borrower `POST /requests` for item 1 with (1) no dates, (2) a start in the past, (3) end before start, (4) a 10-day window, (5) a valid 3-day window starting tomorrow. As the owner, request their own item.
Expected: (1)-(4) `400` with a clear message (the item allows 5 days); (5) `201`, status `PENDING`, `owner_id` set; own item `400`. A second pending request by the same user for the same item is `409`.
Result: [ ] Pass  [ ] Fail   Tester/date:

### P4-02b Who may do what
Steps: on a `PENDING` request: borrower calls `/approve`; a third user calls `/approve`; owner calls `/pickup`; owner calls `/return`; no token calls `/approve`.
Expected: `403`, `403`, `409` (wrong state), `403` (only the borrower returns), `401`.
Result: [ ] Pass  [ ] Fail   Tester/date:

### P4-02c Happy path (loan, no deposit)
Steps: borrower requests item 1 -> owner `/approve` -> owner `/pickup` -> borrower `/return` -> owner `/review-return` `{"isOk":true}`. Check `select status, availability` after each step.
Expected: `APPROVED` (item `RESERVED`, `approved_at` set) -> `ACTIVE` (item `BORROWED`, `picked_up_at` set, `due_date` = end of the requested last day) -> `RETURNED_PENDING_REVIEW` (`returned_at` set) -> `COMPLETED` (item `AVAILABLE`). No deposit step is needed.
Result: [ ] Pass  [ ] Fail   Tester/date:

### P4-02d Reject and cancel
Steps: (a) owner `/reject` a pending request. (b) borrower `/cancel` a pending request. (c) borrower `/cancel` an `APPROVED` request, then owner `/cancel` another `APPROVED` one. (d) try `/cancel` on an `ACTIVE` request.
Expected: (a) `REJECTED`; (b) `CANCELLED`; (c) `CANCELLED` and the item goes back to `AVAILABLE`; (d) `409`. Terminal requests (`REJECTED`, `CANCELLED`, `COMPLETED`...) reject every further action with `409`.
Result: [ ] Pass  [ ] Fail   Tester/date:

### P4-03a Competing requests are superseded
Steps: two borrowers request item 1; the owner approves one.
Expected: the other request becomes `SUPERSEDED` in the same step; the dashboard shows "Item went to someone else". The item cannot be requested again until it is available.
Result: [ ] Pass  [ ] Fail   Tester/date:

### P4-03b Concurrent approval race
Steps: two borrowers each have a `PENDING` request for item 1. Fire both approvals at the same instant, e.g. in bash: `curl -s -o /dev/null -w "%{http_code}\n" -X POST $B/requests/ID1/approve -H "Authorization: Bearer $OWNER" & curl -s -o /dev/null -w "%{http_code}\n" -X POST $B/requests/ID2/approve -H "Authorization: Bearer $OWNER" & wait`. Repeat a few times with fresh requests. Also fire the same approval twice at once.
Expected: always exactly one `200` and one `409`; never two `APPROVED`/`ACTIVE` rows for the item (`select resourceId, count(*) from requests where status in ('APPROVED','ACTIVE','OVERDUE','RETURNED_PENDING_REVIEW','DISPUTED') group by 1 having count(*) > 1;` returns no rows). Inserting a second occupying row by hand fails on `UQ_requests_one_occupying_per_resource`.
Result: [ ] Pass  [ ] Fail   Tester/date:

### P4-04 Donations skip return
Steps: borrower requests item 3 (no dates needed) -> owner `/approve` -> owner `/pickup`.
Expected: request goes straight to `COMPLETED` (never `ACTIVE`), `picked_up_at` set, no `due_date`; the item becomes `UNAVAILABLE` and leaves discovery.
Result: [ ] Pass  [ ] Fail   Tester/date:

### P4-05 Overdue flagging
Steps: get a loan to `ACTIVE`, then `update requests set due_date = now() - interval '1 hour' where id = X;`. Wait for the sweep (`OVERDUE_SWEEP_MINUTES`, default 15; set it to 1 in `.env` and restart to test quickly) or restart the API (sweeps once at boot). Then borrower `/return`.
Expected: status becomes `OVERDUE` (log line "Flagged overdue requests"); dashboard shows a red "Overdue" pill; borrower can still `/return` -> `RETURNED_PENDING_REVIEW`. Requests not past due are untouched. `EXPLAIN` on the sweep query can use `IDX_requests_due_active`.
Result: [ ] Pass  [ ] Fail   Tester/date:

### P4-06a Dashboard and request form (browser)
Steps: on Discovery open a loan: the form has From/Until dates (default today, `Until` never before `From`), optional deposit; a donation shows no date fields. Send a request, then use both dashboards.
Expected: borrower sees dates, status pill and Cancel while `PENDING`/`APPROVED`; owner sees Decline/Approve, then Confirm pickup (disabled with a hint while an unpaid deposit exists), then, after return, Confirm all good / Report issue. The "needs action" counter matches. Failed actions show an error toast.
Result: [ ] Pass  [ ] Fail   Tester/date:

### P4-06b Pickup location reveal
Steps: as the borrower call `GET /users/me/requests` for a `PENDING`, a `SUPERSEDED` and an `APPROVED` request on the same item; compare `resource.location` with the DB.
Expected: `PENDING`/`REJECTED`/`CANCELLED`/`SUPERSEDED` show the obfuscated pin (differs from the DB point); `APPROVED` and later show the exact point; the owner always sees the exact point. The dashboard shows an "Exact pickup spot" link only from `APPROVED` onward.
Result: [ ] Pass  [ ] Fail   Tester/date:

### P4-06c No counterparty data leak
Steps: inspect `GET /users/me/requests` as a borrower and as an owner.
Expected: `requester` and `resource.owner` contain only `id, name, reputation, verification_status`: no email, phone, hash or home location.
Result: [ ] Pass  [ ] Fail   Tester/date:

### P4-07 Optional deposit and disputes
Steps: (a) request with `security_deposit_amount: 30`; approve; owner `/pickup` before payment; borrower `/pay`; owner `/pay`; owner `/pickup`. (b) request with no deposit, then `/pay`. (c) after a return, owner `/review-return` `{"isOk":false,"reason":"cracked"}`, then admin `POST /disputes/ID/resolve`. (d) borrower cancels an approved request whose deposit was paid.
Expected: (a) pickup `409` until paid; owner `/pay` `403`; then `ACTIVE`. (b) `400`, there is no deposit. (c) `DISPUTED` and a dispute row; resolving gives `RESOLVED_REFUNDED` (item `AVAILABLE`) or `RESOLVED_PAID_TO_OWNER` (item `UNAVAILABLE`). (d) `deposit_paid` returns to false.
Result: [ ] Pass  [ ] Fail   Tester/date:

### P4-08 Item guards
Steps: try to delete or pause an item while its request is `APPROVED`/`ACTIVE`/`OVERDUE`/`RETURNED_PENDING_REVIEW`/`DISPUTED`; delete an item that only has `PENDING` requests.
Expected: `409` in the first case; in the second the item is soft-deleted and its pending requests become `REJECTED`.
Result: [ ] Pass  [ ] Fail   Tester/date:
