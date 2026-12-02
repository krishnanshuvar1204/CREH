import { AppDataSource } from "../data-source";
import { Request as RequestEntity } from "../entity/Request";
import { NotificationType } from "../entity/Notification";
import { Review } from "../entity/Review";
import { User } from "../entity/User";
import { badRequest, conflict, forbidden, notFound } from "../lib/errors";
import { enqueueReputation } from "../queue/queues";
import { notify } from "./notificationService";
import { FINISHED_STATUSES } from "./reputationService";

const reviews = () => AppDataSource.getRepository(Review);

// P6-01: only the two parties of a finished exchange, once per direction, rating 1-5 (validated by Zod).
export const createReview = async (
    reviewerId: number,
    input: { revieweeId: number; requestId: number; rating: number; comment: string }
) => {
    const r = await AppDataSource.getRepository(RequestEntity).findOne({
        where: { id: input.requestId },
        relations: ["resource", "resource.owner", "requester"],
        withDeleted: true,
    });
    if (!r) throw notFound("Request not found");
    const parties = [r.requester.id, r.resource.owner.id];
    if (!parties.includes(reviewerId)) throw forbidden("You are not part of this exchange");
    if (reviewerId === input.revieweeId || !parties.includes(input.revieweeId)) {
        throw badRequest("Reviewee must be the other party of the exchange");
    }
    if (!FINISHED_STATUSES.includes(r.status)) throw conflict("You can review once the exchange is completed");

    if (await reviews().existsBy({ request: { id: r.id }, reviewer: { id: reviewerId } })) {
        throw conflict("You have already reviewed this exchange");
    }
    let saved: Review;
    try {
        saved = await reviews().save(
            reviews().create({
                reviewer: { id: reviewerId } as User,
                reviewee: { id: input.revieweeId } as User,
                request: { id: r.id } as RequestEntity,
                rating: input.rating,
                comment: input.comment,
            })
        );
    } catch (err) {
        if ((err as { code?: string }).code === "23505") throw conflict("You have already reviewed this exchange"); // race
        throw err;
    }

    const reviewerName = reviewerId === r.requester.id ? r.requester.name : r.resource.owner.name;
    await Promise.all([
        enqueueReputation(input.revieweeId),
        notify({
            userId: input.revieweeId,
            type: NotificationType.REVIEW_RECEIVED,
            title: `New review from ${reviewerName}`,
            body: `${reviewerName} gave you ${input.rating} out of 5 for "${r.resource.title}".`,
            requestId: r.id,
            dedupeKey: `review:${saved.id}`,
        }),
    ]);
    return { id: saved.id, rating: saved.rating, comment: saved.comment, created_at: saved.created_at, request_id: r.id };
};

// Public list: reviewer is exposed as { id, name } only (never email).
export const listReviewsFor = async (userId: number, limit = 50, offset = 0) => {
    const [rows, total] = await reviews().findAndCount({
        where: { reviewee: { id: userId } },
        relations: ["reviewer", "request", "request.resource"],
        order: { created_at: "DESC" },
        take: limit,
        skip: offset,
        withDeleted: true,
    });
    return {
        total,
        items: rows.map((v) => ({
            id: v.id,
            rating: v.rating,
            comment: v.comment,
            created_at: v.created_at,
            reviewer: { id: v.reviewer.id, name: v.reviewer.name },
            resource_title: v.request?.resource?.title ?? null,
        })),
    };
};
