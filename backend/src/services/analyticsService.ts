import { AppDataSource } from "../data-source";

const q = <T = any>(sql: string, args: unknown[] = []): Promise<T[]> => AppDataSource.query(sql, args);
const n = (v: unknown) => Number(v ?? 0);
const countMap = (rows: { k: string; c: string }[]) => Object.fromEntries(rows.map((r) => [r.k, n(r.c)]));

// Admin dashboard numbers (FR-G-4). Every figure is a plain COUNT/AVG over the live tables so it can be
// checked against psql. "Live" users/listings exclude soft-deleted rows.
export const summary = async () => {
    const [users] = await q(`
        SELECT COUNT(*) AS total,
               COUNT(*) FILTER (WHERE suspended_at IS NOT NULL) AS suspended,
               COUNT(*) FILTER (WHERE verification_status IN ('email_verified','community_pending','community_verified')) AS email_verified,
               COUNT(*) FILTER (WHERE verification_status = 'community_verified') AS community_verified,
               COUNT(*) FILTER (WHERE verification_status = 'community_pending') AS community_pending,
               COUNT(*) FILTER (WHERE created_at >= now() - interval '30 days') AS new_30d
          FROM users WHERE deleted_at IS NULL`);

    const [listings] = await q(`
        SELECT COUNT(*) AS total,
               COUNT(*) FILTER (WHERE hidden_at IS NOT NULL) AS hidden,
               COUNT(*) FILTER (WHERE resource_type = 'DONATION') AS donations,
               COUNT(*) FILTER (WHERE created_at >= now() - interval '30 days') AS new_30d
          FROM resources WHERE deleted_at IS NULL`);
    const byCategory = await q(`SELECT category AS k, COUNT(*) AS c FROM resources WHERE deleted_at IS NULL GROUP BY 1 ORDER BY 2 DESC`);
    const byAvailability = await q(`SELECT availability AS k, COUNT(*) AS c FROM resources WHERE deleted_at IS NULL GROUP BY 1`);

    const [exchanges] = await q(`
        SELECT COUNT(*) AS total,
               COUNT(*) FILTER (WHERE status IN ('COMPLETED','RESOLVED_REFUNDED','RESOLVED_PAID_TO_OWNER')) AS completed,
               COUNT(*) FILTER (WHERE status IN ('APPROVED','ACTIVE','OVERDUE','RETURNED_PENDING_REVIEW')) AS in_progress,
               COUNT(*) FILTER (WHERE status = 'OVERDUE') AS overdue,
               COUNT(*) FILTER (WHERE created_at >= now() - interval '30 days') AS new_30d,
               -- Request-to-decision time: created -> approved. Declines are not timestamped, so they are excluded.
               ROUND((AVG(EXTRACT(EPOCH FROM (approved_at - created_at))) FILTER (WHERE approved_at IS NOT NULL) / 3600)::numeric, 2) AS avg_hours_to_approval
          FROM requests`);
    const byStatus = await q(`SELECT status AS k, COUNT(*) AS c FROM requests GROUP BY 1`);

    const [moderation] = await q(`
        SELECT (SELECT COUNT(*) FROM reports WHERE status = 'OPEN') AS open_reports,
               (SELECT COUNT(*) FROM disputes WHERE status = 'OPEN') AS open_disputes,
               (SELECT COUNT(*) FROM reviews) AS reviews,
               (SELECT COUNT(*) FROM community_groups) AS groups`);

    const completed = n(exchanges.completed);
    const decided = completed + n(await q(`SELECT COUNT(*) AS c FROM requests WHERE status IN ('REJECTED','CANCELLED','SUPERSEDED')`).then((r) => r[0].c));
    return {
        generated_at: new Date().toISOString(),
        users: {
            total: n(users.total),
            suspended: n(users.suspended),
            email_verified: n(users.email_verified),
            community_verified: n(users.community_verified),
            community_pending: n(users.community_pending),
            new_last_30_days: n(users.new_30d),
        },
        listings: {
            total: n(listings.total),
            hidden: n(listings.hidden),
            donations: n(listings.donations),
            new_last_30_days: n(listings.new_30d),
            by_category: countMap(byCategory),
            by_availability: countMap(byAvailability),
        },
        exchanges: {
            total: n(exchanges.total),
            completed,
            in_progress: n(exchanges.in_progress),
            overdue: n(exchanges.overdue),
            new_last_30_days: n(exchanges.new_30d),
            by_status: countMap(byStatus),
            avg_hours_to_approval: exchanges.avg_hours_to_approval === null ? null : n(exchanges.avg_hours_to_approval),
            completion_rate: decided ? Math.round((completed / decided) * 1000) / 10 : null, // % of finished requests that completed
        },
        moderation: {
            open_reports: n(moderation.open_reports),
            open_disputes: n(moderation.open_disputes),
            reviews: n(moderation.reviews),
            groups: n(moderation.groups),
        },
    };
};
