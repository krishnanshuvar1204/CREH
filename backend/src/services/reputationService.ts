import { In } from "typeorm";
import { AppDataSource } from "../data-source";
import { Request, RequestStatus } from "../entity/Request";
import { Review } from "../entity/Review";
import { User, VerificationStatus } from "../entity/User";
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
// score = clamp( bayesianRating + completionBonus + verificationBonus , 0, 5 )
//  - bayesianRating: time-weighted mean of received ratings, pulled toward PRIOR_RATING by PRIOR_WEIGHT
//    virtual reviews, so one 5-star review does not outrank twenty 4.8s. Review weight halves every
//    HALF_LIFE_DAYS, so recent behaviour counts more.
//  - completionBonus: 0.2 * log10(1 + completed exchanges), capped at 0.4 (diminishing returns).
//  - verificationBonus: +0.05 verified email, +0.2 community verified.
export const PRIOR_RATING = 4.0;
export const PRIOR_WEIGHT = 3;
export const HALF_LIFE_DAYS = 365;
const COMPLETION_BONUS_MAX = 0.4;

export const computeScore = (
    ratings: { rating: number; created_at: Date }[],
    completed: number,
    status: VerificationStatus,
    now = new Date()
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
    const score = ratingSum / weightSum + completionBonus + verificationBonus;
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
const loadStats = async (userId: number) => {
    const rows: { completed: string; given: string; donated: string }[] = await AppDataSource.query(
        `SELECT
            COUNT(*) AS completed,
            COUNT(*) FILTER (WHERE r.owner_id = $1) AS given,
            COUNT(*) FILTER (WHERE r.owner_id = $1 AND res.resource_type = 'DONATION') AS donated
         FROM requests r
         JOIN resources res ON res.id = r."resourceId"
         WHERE (r.owner_id = $1 OR r."requesterId" = $1) AND r.status = ANY($2)`,
        [userId, FINISHED_STATUSES]
    );
    const reviews = await AppDataSource.getRepository(Review).find({
        where: { reviewee: { id: userId } },
        select: { id: true, rating: true, created_at: true },
    });
    const review_count = reviews.length;
    const average_rating = review_count ? reviews.reduce((a, r) => a + r.rating, 0) / review_count : null;
    return {
        reviews,
        stats: {
            completed: Number(rows[0].completed),
            given: Number(rows[0].given),
            donated: Number(rows[0].donated),
            review_count,
            average_rating: average_rating === null ? null : Math.round(average_rating * 100) / 100,
        } as Stats,
    };
};

const cacheKey = (userId: number) => `reputation:v3:${userId}`;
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
    const { reviews, stats } = await loadStats(userId);
    const score = computeScore(reviews as Review[], stats.completed, user.verification_status);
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
