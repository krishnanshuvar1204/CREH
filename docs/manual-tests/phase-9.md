# Phase 9 manual checklist: Deposits, payments and exchange lifecycle

Setup: `docker compose up -d`; in `backend/`: `npm run db:migrate && npm run seed && npm run dev`; in `frontend/`: `npm run dev`.
Set in `backend/.env`: `RAZORPAY_KEY_ID` / `RAZORPAY_KEY_SECRET` (test mode) and, in `frontend/.env`, `VITE_RAZORPAY_KEY_ID` (same key id). For the timeout checks also set small values, e.g. `REQUEST_EXPIRY_HOURS=0.01 PAYMENT_WINDOW_HOURS=0.01 NO_SHOW_GRACE_HOURS=0.01 DISPUTE_RESPONSE_HOURS=0.01` (about 36 s) and restart.
Accounts: `admin@creh.com` / `admin` (admin), `test@creh.com` / `test`, plus one self-registered verified user. Below, **Owner** lists the item and **Borrower** requests it.
Razorpay test card: `4111 1111 1111 1111`, any future expiry, any CVV, any OTP on the test bank page (UPI: `success@razorpay`). Check Razorpay's current test-mode docs if these change.

## P9-01 Deposit is set by the owner

### P9-01a Owner sets it, borrower cannot
Steps: as Owner create a loan listing with "Refundable deposit" 300; try a donation with a deposit; as Borrower open the request form for it; send `POST /api/requests` with `security_deposit_amount: 1`.
Expected: the donation form hides the field and the API rejects a deposit on a donation (400); the borrower sees "Deposit ₹300 (set by the owner)" and has no input; the injected `security_deposit_amount` is ignored and the request carries 300; discovery cards show the ₹300 chip.
Result: [ ] Pass  [ ] Fail   Tester/date:

### P9-01b Edit lock and snapshot
Steps: Borrower requests the item (PENDING); Owner changes the deposit to 500 and then approves; start a second request; Owner approves the first, then tries to change the deposit / type / location while it is APPROVED.
Expected: the first request still shows ₹300 (snapshot); a change of deposit, type, location or duration during an exchange → 409 with an explanation; editing the title still works.
Result: [ ] Pass  [ ] Fail   Tester/date:

## P9-02 Paying the deposit

### P9-02a Happy path
Steps: Owner approves; Borrower clicks "Pay deposit" on the dashboard and completes the popup with the test card.
Expected: the request shows "Deposit ₹300 held"; "Pickup" is enabled for the owner; Razorpay dashboard shows the payment as captured. There is no `POST /requests/:id/pay` (404).
Result: [ ] Pass  [ ] Fail   Tester/date:

### P9-02b The amount and request cannot be tampered with
Steps: call `POST /api/create-order` with `{requestId, amount: 1}` as Borrower; as another user with the Borrower's request id; for a PENDING request; call `POST /api/verify-payment` with another request's id.
Expected: the extra amount is ignored (order is 30000 paise); the stranger gets 403; PENDING → 409; verify against the wrong request → rejected and no deposit is marked paid.
Result: [ ] Pass  [ ] Fail   Tester/date:

### P9-02c Webhook recovery
Steps: expose the API with a tunnel, add the webhook in Razorpay with the secret in `.env`; start a payment, close the popup right after paying (before the app confirms). Also `curl -X POST /api/webhooks/razorpay -d '{}'` without a signature.
Expected: within a few seconds the request shows the deposit as held; the unsigned call → 400.
Result: [ ] Pass  [ ] Fail   Tester/date:

### P9-02d Pay versus cancel
Steps: Borrower opens the popup; Owner cancels the approval; Borrower then pays.
Expected: the request stays CANCELLED, the payment is refunded in full (Razorpay shows a refund), the borrower is told.
Result: [ ] Pass  [ ] Fail   Tester/date:

## P9-03 Money back, and when it is not

### P9-03a Cancel and confirmed return refund
Steps: with a held deposit, Borrower cancels before pickup (new request: complete a loan and Owner confirms the return OK).
Expected: both end with the deposit "refunded" and a Razorpay refund for the full amount; a notification "deposit refunded" to the borrower; no payout is queued for the owner.
Result: [ ] Pass  [ ] Fail   Tester/date:

### P9-03b Refund retry
Steps: temporarily set a wrong `RAZORPAY_KEY_SECRET` and cancel a paid request; restore the key and wait for a sweep (or restart).
Expected: the deposit shows "refund pending" meanwhile (and `payments.refund_error` is filled); after the sweep it is refunded once, not twice.
Result: [ ] Pass  [ ] Fail   Tester/date:

## P9-04 Timeouts

### P9-04a Expiry and no-shows
Steps (with the small env values): leave a PENDING request untouched; approve another and do not pay; approve a third, pay and do not collect it.
Expected after the sweep: the first becomes EXPIRED (owner and borrower notified); the second is cancelled with a reason ("not paid in time") and the item is available again; the third is cancelled, the deposit fully refunded, status reason explains.
Result: [ ] Pass  [ ] Fail   Tester/date:

### P9-04b Silent return
Steps: complete a loan to RETURNED_PENDING_REVIEW and leave it past `OWNER_REVIEW_WINDOW_HOURS`.
Expected: auto-completed, deposit refunded, both notified.
Result: [ ] Pass  [ ] Fail   Tester/date:

## P9-05 Cases and settlement

### P9-05a Owner reports damage; borrower responds
Steps: Owner opens "Report issue" with a reason and a photo; as Borrower open the case, reply with text and a photo.
Expected: the request is DISPUTED, deposit stays held; the borrower is notified; both accounts and photos are visible to both sides; the other person's email is never shown.
Result: [ ] Pass  [ ] Fail   Tester/date:

### P9-05b Settlement without admin
Steps: Borrower proposes owner 40% and tries to accept it themselves; then Owner accepts the proposal.
Expected: the case closes as RESOLVED, the deposit is split 40/60 (refund 60% to the borrower on Razorpay, 40% appears under Admin > Owner payouts); proposing again after closure → 409; you cannot accept your own proposal.
Result: [ ] Pass  [ ] Fail   Tester/date:

### P9-05c Admin decision
Steps: Owner opens a case and the borrower stays silent; as Admin try to decide immediately; wait past `DISPUTE_RESPONSE_HOURS`; decide 70% with a note.
Expected: the early attempt → 409 "response window"; after the window it succeeds, refund 30% to the borrower, 70% queued as payout; the note is shown to both parties; an audit-log entry exists.
Result: [ ] Pass  [ ] Fail   Tester/date:

### P9-05d Non-return and borrower-opened cases
Steps: let a loan go OVERDUE; Owner presses "Claim non-return" before and after `NON_RETURN_CLAIM_DAYS`; separately a Borrower holding an ACTIVE item opens "Report a problem".
Expected: the claim is refused until the day limit passes, then opens a NON_RETURN case; the borrower's case is DISPUTED with the deposit held.
Result: [ ] Pass  [ ] Fail   Tester/date:

## P9-06 Admin payouts

### P9-06a Queue and mark paid
Steps: Admin > Owner payouts after P9-05b/c; press "Mark as paid out" with a note; reload; switch to the paid list.
Expected: the item lists owner (name only), amount and request; after marking it leaves the pending list; marking twice → 409; audit-log entry exists; a non-admin gets 403 on `/api/admin/payouts`.
Result: [ ] Pass  [ ] Fail   Tester/date:
