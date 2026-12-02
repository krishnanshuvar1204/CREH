# Phase 7 manual checklist: Admin & moderation

Setup: `docker compose up -d`, then in `backend/`: `npm run db:setup && npm run seed && npm run dev`; in `frontend/`: `npm run dev`.
Existing database? `npm run db:setup` adds `reports`, `audit_logs`, `resources.hidden_at/hidden_reason` and the `moderation_notice` notification type.
Accounts: admin `admin@creh.com` / `admin` (owns the camera, folding tables), member `test@creh.com` / `test` (owns the drill), plus a self-registered third user.

### P7-01a Admin gate
Steps: call `GET /admin/users`, `/admin/analytics/summary`, `/admin/reports`, `/admin/audit-log` with no token, as `test`, as `admin`. In the UI open `/admin` as `test` and as a logged-out visitor.
Expected: no token `401`; member `403`; admin `200`. UI shows "Admins only" for non-admins.
Result: [ ] Pass  [ ] Fail   Tester/date:

### P7-01b User list, search, filter
Steps: `GET /admin/users?q=test`, `?status=suspended`, `?status=community_pending`, `?status=bogus`, `?limit=1&offset=1`.
Expected: matches by name or email (case-insensitive); filters work; `bogus` -> `400`; `total` is the full count. No password hash anywhere.
Result: [ ] Pass  [ ] Fail   Tester/date:

### P7-01c Suspend / unsuspend
Steps: admin suspends `test` (reason required: try an empty reason, then a real one); `test` calls any endpoint and tries to log in; admin suspends again; admin suspends themselves and another admin; admin lifts the suspension; `test` logs in again.
Expected: empty reason `400`; suspend `200` with `suspended_at`; the suspended user gets `403 This account is suspended` on API calls (existing token) and at login; refresh tokens are revoked; duplicate `409`; self/admin target `400`/`403`; after lifting, login works. Suspended owners' listings vanish from discovery (they reappear after lifting).
Result: [ ] Pass  [ ] Fail   Tester/date:

### P7-01d Community verification decision
Steps: as `test`, submit `POST /users/me/verify-community`; admin `POST /admin/users/:id/verification {decision:"reject"}`; submit again; `{decision:"approve"}`; approve again; approve a user who has not verified their email.
Expected: reject only works on `community_pending` (else `409`) and returns the user to `email_verified`; approve -> `community_verified` (badge in UI, `verified` badge on `/users/:id/reputation`, small score bonus after ~3 s); approving twice `409`; unverified-email user `409`. The member gets a `moderation_notice` notification either way.
Result: [ ] Pass  [ ] Fail   Tester/date:

### P7-02a Hide / restore a listing
Steps: admin `POST /admin/resources/:id/hide {reason}` on the drill (give it a pending request first); then: anonymous `GET /resources/:id`, owner `GET`, admin `GET`, `GET /discovery/nearby`, owner `PATCH`, borrower `POST /requests` for it; then `/unhide`.
Expected: hide `200`; the pending request becomes `REJECTED`; anonymous/other members get `404`, owner and admin still read it; it is missing from discovery; owner edits `403`; new requests `404`; the owner gets a `moderation_notice`. After unhide it is back everywhere. Hiding twice / unhiding a visible item `409`.
Result: [ ] Pass  [ ] Fail   Tester/date:

### P7-02b Remove a listing
Steps: admin `POST /admin/resources/:id/remove {reason}` on an item with an approved/active exchange, then on an idle item; `GET /admin/resources?state=deleted`.
Expected: with an exchange in progress `409` (hide it instead); idle item `200`, soft-deleted (history intact, pending requests rejected, `state=deleted` lists it); owner notified.
Result: [ ] Pass  [ ] Fail   Tester/date:

### P7-03a Filing reports
Steps: as `test` and the third user: `POST /reports {target_type, target_id, reason, details}` for a user and for a listing; report yourself / your own item; report the same target twice; unknown listing id; reason `nope`; as an unverified user.
Expected: `201` first time; self/own item `400`; duplicate open report `409`; unknown target `404`; bad reason `400`; unverified `403`; anonymous `401`.
Result: [ ] Pass  [ ] Fail   Tester/date:

### P7-03b Queue and resolve
Steps: `GET /admin/reports` (default OPEN, oldest first), `?status=all`, `?type=user`; resolve with `{outcome:"dismissed",action:"none",note}`; `{outcome:"dismissed",action:"hide_resource"}`; `{outcome:"resolved",action:"hide_resource"}` on a listing report; `suspend_user`; `hide_resource` on a user report; resolve a closed report; `remove_resource` on an item with an exchange in progress.
Expected: dismissed+action `400`; hide on a user report `400`; each successful resolve closes the report, performs the action, writes audit entries and notifies the reporter; closed report `409`; a refused action (exchange in progress, or suspending an admin) returns the error and leaves the report **OPEN**.
Result: [ ] Pass  [ ] Fail   Tester/date:

### P7-03c Disputes still work
Steps: run the Phase 4 dispute flow; open `/admin/disputes`.
Expected: the existing dispute panel works unchanged under the new "Disputes" tab; `/disputes` API unchanged.
Result: [ ] Pass  [ ] Fail   Tester/date:

### P7-04 Analytics numbers match the DB
Steps: `GET /admin/analytics/summary`; compare with psql: `select count(*) from users where deleted_at is null;`, `select count(*) from resources where deleted_at is null;`, `select status,count(*) from requests group by 1;`, `select count(*) from reports where status='OPEN';`, `select count(*) from disputes where status='OPEN';`, hidden listings, suspended users, category mix, average of `approved_at - created_at` for approved requests.
Expected: every figure equals the SQL result. `avg_hours_to_approval` covers approved requests only (declines carry no timestamp). `completion_rate` = completed / (completed + rejected + cancelled + superseded).
Result: [ ] Pass  [ ] Fail   Tester/date:

### P7-04b Audit log
Steps: perform several admin actions; `GET /admin/audit-log?limit=5`.
Expected: newest first, each row `{admin, action, target_type, target_id, note}`; every action above wrote one entry (`user.suspend`, `resource.hide`, `report.resolved`…).
Result: [ ] Pass  [ ] Fail   Tester/date:

### P7 UI
Steps: as admin walk Overview, Users (search, filter, suspend/lift, approve/decline verification), Listings (hide/restore/remove with reason dialog), Reports (review, dismiss, act), Disputes. As a member use "Report this listing" (Discovery detail) and "Report this user" (`/users/:id`). Stop the API and reload each admin page.
Expected: actions update the lists without a reload; errors show inline; reports confirm with "Thanks"; with the API down the admin pages show labelled **Demo data** and mutations fail with an error (no fake success).
Result: [ ] Pass  [ ] Fail   Tester/date:
