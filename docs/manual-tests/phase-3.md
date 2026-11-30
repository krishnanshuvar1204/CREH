# Phase 3 manual checklist: Location-based discovery

Setup: `docker compose up -d`, then in `backend/`: `npm run migration:run && npm run seed && npm run seed:discovery && npm run dev`; in `frontend/`: `npm run dev`.
`seed:discovery` places `[P3]` listings due north of 37.7749, -122.4194 at 300 / 800 / 1500 / 1800 / 4000 m, plus: one 800 m item with a 500 m sharing radius, one RESERVED (600 m), one paused (700 m). The base seed adds three more items at about 500 m, 1100 m and 1200 m.
Curl examples use `B=http://localhost:5000/api` and `L="lat=37.7749&lng=-122.4194"`. The endpoint is public.

### P3-01 Migration (geography + GiST)
Steps: on a DB at Phase 2, run `npm run migration:run`; in psql: `select format_type(atttypid, atttypmod) from pg_attribute where attrelid='resources'::regclass and attname='location';` and `\d resources`. Then `npm run migration:revert` and `migration:run` again.
Expected: type is `geography(Point,4326)`; a GiST index on `location` exists (`IDX_6d9de077c3d0e3dafe3f31207a`); revert and re-run both succeed; existing listings keep their coordinates.
Result: [ ] Pass  [ ] Fail   Tester/date:

### P3-02a Radius
Steps: `curl "$B/discovery/nearby?$L&radius_m=500"`, then `1000`, `2000`, `5000`.
Expected: 500 -> the 300 m and ~500 m items; 1000 adds the 800 m book item; 2000 adds items up to 1800 m; 5000 adds the 4000 m item. The 800 m item with the 500 m sharing radius never appears at any radius (owner radius also limits who can see it). No `[P3] ... paused` item at any radius.
Result: [ ] Pass  [ ] Fail   Tester/date:

### P3-02b Validation
Steps: `radius_m=3000`; `category=Tools`; `availability=UNAVAILABLE`; `limit=100`; `lat=abc`.
Expected: each returns `400 Validation failed` naming the field. Omitting `radius_m` behaves as 5000.
Result: [ ] Pass  [ ] Fail   Tester/date:

### P3-02c Category and availability filters
Steps: `category=tools,books` (also try `category=tools&category=books`); `availability=RESERVED`; `availability=AVAILABLE,RESERVED`; no availability param.
Expected: category returns only those categories (OR). `RESERVED` returns only the reserved fixture; the default (no param) returns AVAILABLE only; the combined value returns both. Paused and soft-deleted items never appear.
Result: [ ] Pass  [ ] Fail   Tester/date:

### P3-02d Sort and pagination
Steps: `sort=distance` (default), `sort=recent`; `limit=3` then `limit=3&offset=3`.
Expected: distance sort is nearest-first; `recent` is newest-first (the last seeded fixture first). Response has `items, total, limit, offset, has_more`; `total` is the full match count regardless of limit; pages do not overlap and `has_more` is false on the last page.
Result: [ ] Pass  [ ] Fail   Tester/date:

### P3-02e Hidden listings
Steps: suspend an owner (`update users set suspended_at = now() where id = <owner>`), then soft-delete a listing in the UI.
Expected: neither the suspended owner's items nor the deleted item appear in discovery. Undo the suspension afterwards.
Result: [ ] Pass  [ ] Fail   Tester/date:

### P3-03a Location privacy
Steps: compare `select id, ST_Y(location::geometry), ST_X(location::geometry) from resources where title like '[P3] 300%'` with the same item in `GET $B/discovery/nearby`. Repeat the API call several times. Also `GET $B/resources/<id>` with no token, then with the owner's token. Also check discovery response keys.
Expected: API coordinates differ from the DB's by roughly 100-300 m and are identical on every call; `distance_m` is a multiple of 50. The anonymous and non-owner `GET /resources/<id>` return the same obfuscated point; the owner gets the exact point. No owner email or home location anywhere in discovery. A sent-but-pending request in the borrower's `/users/me/requests` shows the obfuscated point; after the owner accepts it shows the exact point.
Result: [ ] Pass  [ ] Fail   Tester/date:

### P3-04 Discovery UI
Steps: log in as `test@creh.com`, set a home location in Settings, open Discovery. Then: switch each of the four radius buttons; toggle a couple of category chips (multi) and "All"; toggle Reserved/Borrowed (the last selected status cannot be turned off); change Sort; "Load more" (set a small `PAGE_SIZE` or add 20+ items); drag the map far away.
Expected: map opens centred on the saved home location (signed out: device location, else the default); the list count matches the API `total`; each control refetches and the list changes accordingly; distances show as "450 m" / "1.2 km"; dragging shows "Search this area" which re-anchors the search; the detail dialog says the pin is approximate. Layout works at phone width. Stop the API: the list shows sample items with the "Demo data" badge and the filters still work on them.
Result: [ ] Pass  [ ] Fail   Tester/date:

### P3-05 Distance fixtures, index scan and latency
Steps: in psql run
`set enable_seqscan = off; explain analyze select id from resources r where r.deleted_at is null and ST_DWithin(r.location, ST_SetSRID(ST_MakePoint(-122.4194, 37.7749), 4326)::geography, 2000);`
Then time the 5 km search: `curl -s -o /dev/null -w "%{time_total}\n" "$B/discovery/nearby?$L&radius_m=5000"` (run 5 times; ignore the first).
Expected: the plan shows `Index Scan using "IDX_6d9de077c3d0e3dafe3f31207a"` (tiny tables may need `enable_seqscan = off`; with a large table it should be chosen unaided). Warm response times stay well under 300 ms. Record the numbers here:
Result: [ ] Pass  [ ] Fail   Tester/date:   Plan/latency:
