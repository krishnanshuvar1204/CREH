import { In } from "typeorm";
import { AppDataSource } from "../data-source";
import { Request, RequestStatus } from "../entity/Request";
import { Review } from "../entity/Review";
import { User, VerificationStatus } from "../entity/User";
import { env } from "../config/env";
import { cacheDel, cacheGet, cacheSet } from "../lib/cache";
import { notFound } from "../lib/errors";
import { logger } from "../lib/logger";

// Exchanges that count as "done" for both parties (and that may be reviewed).
export const FINISHED_STATUSES = [
    RequestStatus.COMPLETED,
    RequestStatus.RESOLVED_REFUNDED,
    RequestStatus.RESOLVED_PAID_TO_OWNER,
];

// ---- Formula (FR-F-2) ----
// score = clamp( bayesianRating + completionBonus + verificationBonus - penalties , 0, 5 )
//  - bayesianRating: time-weighted mean of received ratings, pulled toward PRIOR_RATING by PRIOR_WEIGHT
//    virtual reviews, so one 5-star review does not outrank twenty 4.8s. Review weight halves every
//    HALF_LIFE_DAYS, so recent behaviour counts more.
//  - completionBonus: 0.2 * log10(1 + completed exchanges), capped at 0.4 (diminishing returns).
//  - verificationBonus: +0.05 verified email, +0.2 community verified.
//  - penalties: subtracted. (a) no-shows an owner explicitly chose to penalise (a timeout never does), each
//    NO_SHOW_REPUTATION_PENALTY; (b) admin-decided disputes lost by a clear margin, each DISPUTE_LOSS_PENALTY.
//    Both fade with the same half-life as reviews and are capped separately.
//  - anti-farming: at most REPUTATION_MAX_PER_COUNTERPARTY exchanges and reviews from one other person count, only
//    revealed (blind) reviews count, and an exchange you LOST an admin dispute on gives you no completion credit.
export const PRIOR_RATING = 4.0;
export const PRIOR_WEIGHT = 3;
export const HALF_LIFE_DAYS = 365;
const COMPLETION_BONUS_MAX = 0.4;

export const computeScore = (
    ratings: { rating: number; created_at: Date }[],
    completed: number,
    status: VerificationStatus,
    now = new Date(),
    penalties: { noShows?: Date[]; disputeLosses?: Date[] } = {}
): number => {
    let weightSum = PRIOR_WEIGHT;
    let ratingSum = PRIOR_RATING * PRIOR_WEIGHT;
    for (const r of ratings) {
        const ageDays = Math.max(0, (now.getTime() - r.created_at.getTime()) / 86_400_000);
        const w = Math.pow(0.5, ageDays / HALF_LIFE_DAYS);
        weightSum += w;
        ratingSum += w * r.rating;
    }
    const completionBonus = Math.min(COMPLETION_BONUS_MAX, 0.2 * Math.log10(1 + completed));
    const verificationBonus =
        status === VerificationStatus.COMMUNITY_VERIFIED ? 0.2 : status === VerificationStatus.UNVERIFIED ? 0 : 0.05;
    const faded = (events: Date[] | undefined, each: number, cap: number) => {
        let total = 0;
        for (const at of events ?? []) {
            const ageDays = Math.max(0, (now.getTime() - at.getTime()) / 86_400_000);
            total += each * Math.pow(0.5, ageDays / HALF_LIFE_DAYS);
        }
        return Math.min(cap, total);
    };
    const penalty =
        faded(penalties.noShows, env.NO_SHOW_REPUTATION_PENALTY, env.NO_SHOW_PENALTY_CAP) +
        faded(penalties.disputeLosses, env.DISPUTE_LOSS_PENALTY, env.DISPUTE_LOSS_PENALTY_CAP);
    const score = ratingSum / weightSum + completionBonus + verificationBonus - penalty;
    return Math.round(Math.min(5, Math.max(0, score)) * 100) / 100;
};

// ---- Badges (FR-F-3) ----
export interface Badge {
    key: string;
    label: string;
    description: string;
}

interface Stats {
    completed: number;
    given: number; // exchanges completed as the owner
    donated: number; // donations handed over
    review_count: number;
    average_rating: number | null;
}

export const computeBadges = (status: VerificationStatus, s: Stats): Badge[] => {
    const b: Badge[] = [];
    if (status === VerificationStatus.COMMUNITY_VERIFIED) {
        b.push({ key: "verified", label: "Community verified", description: "Identity confirmed by the community team" });
    }
    if (s.completed >= 1) b.push({ key: "first_exchange", label: "First exchange", description: "Completed a first exchange" });
    if (s.completed >= 5) b.push({ key: "reliable_5", label: "Reliable neighbour", description: "Completed 5 exchanges" });
    if (s.completed >= 25) b.push({ key: "pillar_25", label: "Community pillar", description: "Completed 25 exchanges" });
    if (s.donated >= 1) b.push({ key: "generous", label: "Generous giver", description: "Gave an item away for free" });
    if (s.given >= 10) b.push({ key: "super_lender", label: "Super lender", description: "Lent to others 10 times" });
    if (s.review_count >= 5 && (s.average_rating ?? 0) >= 4.8) {
        b.push({ key: "top_rated", label: "Top rated", description: "Average rating of 4.8+ across 5+ reviews" });
    }
    return b;
};

// ---- Stats ----
// "User $1 LOST an admin-decided dispute on request r": the other side raised it and the admin gave them clearly more
// than half the deposit. Raising a case is never penalised, and a negotiated settlement is not a verdict, so only
// ADMIN rulings count. Needs `d` (the dispute) and `r` (the request) in scope.
const lostAdminDispute = (user: string) => `(
    d.id IS NOT NULL AND d."raisedById" <> ${user}
    AND (CASE WHEN d."raisedById" = r.owner_id THEN d.resolved_owner_percent ELSE 100 - d.resolved_owner_percent END) > 50
)`;

export const loadStats = async (userId: number) => {
    // Completed exchanges, minus the ones this user lost a ruling on, and with at most N per counterparty so two
    // accounts cannot pump each other's score by trading the same item back and forth.
    const rows: { completed: string; given: string; donated: string }[] = await AppDataSource.query(
        `WITH mine AS (
             SELECT r.id,
                    CASE WHEN r.owner_id = $1 THEN r."requesterId" ELSE r.owner_id END AS other_id,
                    (r.owner_id = $1) AS as_owner,
                    (res.resource_type = 'DONATION') AS donation
               FROM requests r
               JOIN resources res ON res.id = r."resourceId"
               LEFT JOIN disputes d ON d."requestId" = r.id AND d.status = 'RESOLVED' AND d.resolution = 'ADMIN'
              WHERE (r.owner_id = $1 OR r."requesterId" = $1) AND r.status = ANY($2)
                AND NOT ${lostAdminDispute("$1")}
         ), ranked AS (
             SELECT *, ROW_NUMBER() OVER (PARTITION BY other_id ORDER BY id) AS rn FROM mine
         )
         SELECT COUNT(*) FILTER (WHERE rn <= $3) AS completed,
                COUNT(*) FILTER (WHERE rn <= $3 AND as_owner) AS given,
                COUNT(*) FILTER (WHERE rn <= $3 AND as_owner AND donation) AS donated
           FROM ranked`,
        [userId, FINISHED_STATUSES, env.REPUTATION_MAX_PER_COUNTERPARTY]
    );

    // Only revealed (blind) reviews count, and only the latest N from any single reviewer.
    const reviews: { id: number; rating: number; created_at: Date }[] = await AppDataSource.query(
        `SELECT id, rating, created_at FROM (
             SELECT v.id, v.rating, v.created_at,
                    ROW_NUMBER() OVER (PARTITION BY v."reviewerId" ORDER BY v.created_at DESC, v.id DESC) AS rn
               FROM reviews v
              WHERE v."revieweeId" = $1 AND v.revealed_at IS NOT NULL
         ) q WHERE rn <= $2`,
        [userId, env.REPUTATION_MAX_PER_COUNTERPARTY]
    );

    const noShowRows: { at: Date }[] = await AppDataSource.query(
        `SELECT no_show_reported_at AS at FROM requests
          WHERE "requesterId" = $1 AND no_show_penalty = true AND no_show_reported_at IS NOT NULL`,
        [userId]
    );
    const lossRows: { at: Date }[] = await AppDataSource.query(
        `SELECT d.resolved_at AS at
           FROM disputes d JOIN requests r ON r.id = d."requestId"
          WHERE d.status = 'RESOLVED' AND d.resolution = 'ADMIN' AND d.resolved_at IS NOT NULL
            AND (r.owner_id = $1 OR r."requesterId" = $1)
            AND ${lostAdminDispute("$1")}`,
        [userId]
    );

    const review_count = reviews.length;
    const average_rating = review_count ? reviews.reduce((a, r) => a + r.rating, 0) / review_count : null;
    return {
        reviews: reviews.map((v) => ({ rating: v.rating, created_at: new Date(v.created_at) })),
        penalties: {
            noShows: noShowRows.map((r) => new Date(r.at)),
            disputeLosses: lossRows.map((r) => new Date(r.at)),
        },
        stats: {
            completed: Number(rows[0].completed),
            given: Number(rows[0].given),
            donated: Number(rows[0].donated),
            review_count,
            average_rating: average_rating === null ? null : Math.round(average_rating * 100) / 100,
        } as Stats,
    };
};

const cacheKey = (userId: number) => `reputation:v4:${userId}`;
const CACHE_TTL_S = 300;

export interface Reputation {
    user_id: number;
    name: string;
    avatar_url: string | null;
    score: number;
    review_count: number;
    average_rating: number | null;
    completed_exchanges: number;
    badges: Badge[];
}

// Recomputes, stores users.reputation_score and refreshes the cache. Called by the reputation worker job
// (or inline when the queue is off).
export const recomputeReputation = async (userId: number): Promise<Reputation | null> => {
    const user = await AppDataSource.getRepository(User).findOneBy({ id: userId });
    if (!user) return null;
    const { reviews, stats, penalties } = await loadStats(userId);
    const score = computeScore(reviews, stats.completed, user.verification_status, new Date(), penalties);
    await AppDataSource.getRepository(User).update({ id: userId }, { reputation_score: score });
    const rep: Reputation = {
        user_id: userId,
        name: user.name,
        avatar_url: user.avatar_url ?? null,
        score,
        review_count: stats.review_count,
        average_rating: stats.average_rating,
        completed_exchanges: stats.completed,
        badges: computeBadges(user.verification_status, stats),
    };
    await cacheSet(cacheKey(userId), rep, CACHE_TTL_S);
    return rep;
};

// Public read (cached). Falls back to computing when the cache is cold.
export const getReputation = async (userId: number): Promise<Reputation> => {
    const user = await AppDataSource.getRepository(User).findOneBy({ id: userId });
    if (!user || user.deleted_at) throw notFound("User not found");
    const cached = await cacheGet<Reputation>(cacheKey(userId));
    if (cached) return cached;
    const rep = await recomputeReputation(userId);
    return rep!;
};

export const invalidateReputation = (userId: number) => cacheDel(cacheKey(userId));

// Recompute every user (backfill after deploying Phase 6, or after changing the formula).
export const recomputeAll = async (): Promise<number> => {
    const ids: { id: number }[] = await AppDataSource.query(`SELECT id FROM users WHERE deleted_at IS NULL`);
    for (const { id } of ids) {
        try {
            await recomputeReputation(id);
        } catch (err) {
            logger.error({ err, userId: id }, "Reputation recompute failed");
        }
    }
    return ids.length;
};

// Counts as a request party for the reviewer/prompt lookups below.
export const pendingReviewsFor = async (userId: number) => {
    const reqs = await AppDataSource.getRepository(Request).find({
        where: [
            { requester: { id: userId }, status: In(FINISHED_STATUSES) },
            { owner: { id: userId }, status: In(FINISHED_STATUSES) },
        ],
        relations: ["resource", "resource.owner", "requester"],
        withDeleted: true,
        order: { updated_at: "DESC" },
    });
    if (!reqs.length) return [];
    const done = await AppDataSource.getRepository(Review).find({
        where: { reviewer: { id: userId }, request: { id: In(reqs.map((r) => r.id)) } },
        relations: ["request"],
    });
    const reviewed = new Set(done.map((r) => r.request.id));
    return reqs
        .filter((r) => !reviewed.has(r.id))
        .map((r) => {
            const other = r.requester.id === userId ? r.resource.owner : r.requester;
            return {
                request_id: r.id,
                resource_title: r.resource.title,
                reviewee: { id: other.id, name: other.name },
                completed_at: r.updated_at,
            };
        });
};
