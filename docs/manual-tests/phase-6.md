# Phase 6 manual checklist: Trust & community

Setup: `docker compose up -d`, then in `backend/`: `npm run db:setup -- --reset && npm run seed && npm run dev`; in `frontend/`: `npm run dev`.
Existing database? `npm run db:setup` adds the new tables/enum values/indexes; then run `npm run reputation:recompute` once (new default score is 4.00).
Accounts: owner `admin@creh.com` / `admin`, borrower `test@creh.com` / `test` (both verified). Complete one full loan first (request -> approve -> pickup -> return -> confirm).

### P6-01a Review rules
Steps: before the exchange is COMPLETED `POST /reviews {revieweeId, requestId, rating, comment}` as the borrower; after completion: rating `0` / `6`; reviewee = yourself; a third user; valid review; the same review again; the owner reviewing the borrower.
Expected: before completion `409`; bad rating `400`; self / non-party `400`/`403`; valid -> `201`; duplicate -> `409` ("already reviewed"); the owner's review of the borrower -> `201` (one per direction). `psql`: `UQ_reviews_request_reviewer` exists.
Result: [ ] Pass  [ ] Fail   Tester/date:

### P6-01b Review lists never leak emails
Steps: `GET /users/:id/reviews` (no token), `?limit=1&offset=0`.
Expected: `{total, items[{rating, comment, reviewer:{id,name}, resource_title}]}`; no email or other private fields.
Result: [ ] Pass  [ ] Fail   Tester/date:

### P6-02a Reputation recompute
Steps: after the reviews above wait ~3 s; `GET /users/:id/reputation` for both users; `select id,reputation_score from users`.
Expected: `{user_id,name,score,review_count,average_rating,completed_exchanges,badges}`; `completed_exchanges` = 1 for both even before any review; `score` matches the column; a 5-star review raises the score, a 1-star lowers it. Formula: Bayesian mean (prior 4.0, weight 3, 365-day half-life) + min(0.4, 0.2*log10(1+completed)) + 0.05 (email) / 0.2 (community verified), capped at 5.
Result: [ ] Pass  [ ] Fail   Tester/date:

### P6-02b Async + cache + Redis down
Steps: `redis-cli keys 'reputation*'` after a read; stop Redis, submit another review; start Redis.
Expected: cache key `reputation:v2:<id>` appears (5 min TTL). With Redis down the review still saves (`201`) and the score is recomputed inline (log: "computing inline"); `GET /users/:id/reputation` still works. `QUEUE_ENABLED=false` also works.
Result: [ ] Pass  [ ] Fail   Tester/date:

### P6-02c Backfill
Steps: `npm run reputation:recompute`.
Expected: prints `Recomputed reputation for N users`; seeded users get formula-based scores.
Result: [ ] Pass  [ ] Fail   Tester/date:

### P6-03 Badges
Steps: read reputation for: a user with 1 completed exchange; a donor (complete a DONATION as owner); set a user `community_verified` in SQL; (optional) insert 5 reviews of 5 stars.
Expected: `first_exchange` at 1 completed; `reliable_5` at 5; `pillar_25` at 25; `generous` after giving an item away; `super_lender` after 10 lent; `verified` for community_verified; `top_rated` for 5+ reviews averaging 4.8+.
Result: [ ] Pass  [ ] Fail   Tester/date:

### P6-01c Notifications for reviews
Steps: submit a review; check the reviewee's bell / `GET /notifications`.
Expected: a `review_received` notification (email goes through the queue). The reviewer is not notified.
Result: [ ] Pass  [ ] Fail   Tester/date:

### P6-04a Groups: create / join / leave
Steps: as owner `POST /groups {name}`; again with different casing; borrower `POST /groups/:id/join` twice; `GET /groups?q=map&mine=true`; borrower `leave`; owner `leave`; join an unknown id; create/join as an unverified user.
Expected: create `201` (owner role, 1 member); duplicate name (any case) `409`; join twice -> `200`, still one membership; `mine=true` lists only joined groups; member leave `200`; owner leave `409`; unknown group `404`; unverified user `403`.
Result: [ ] Pass  [ ] Fail   Tester/date:

### P6-04b Announcements
Steps: member tries to post; owner posts; member lists announcements; anonymous and non-member list; check the member's bell and the API log.
Expected: member post `403`; owner post `201`; members get a `group_announcement` notification + email (the author does not); list works for members only (non-member `403`, anonymous `401`).
Result: [ ] Pass  [ ] Fail   Tester/date:

### P6-05 UI
Steps: after a completed exchange open the dashboard as each party; click "Leave a review", submit with and without a rating/comment; open `/users/:id` (also via the owner link in the Discovery detail panel); open `/groups`, create, join, leave, post an announcement as owner; stop the API and reload each page.
Expected: the dashboard shows the real score (no hard-coded 5.0), badges and "Public profile"; the review button disappears after submitting; validation messages show; the profile page lists reviews; the groups pages work end to end; with the API down each page shows labelled **Demo data**, but submitting a review/creating a group shows an error (no fake success).
Result: [ ] Pass  [ ] Fail   Tester/date:
