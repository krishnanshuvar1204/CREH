import { In } from "typeorm";
import { AppDataSource } from "../data-source";
import { Request, RequestStatus } from "../entity/Request";
import { Resource, ResourceAvailability, ResourceType } from "../entity/Resource";
import { User, UserRole } from "../entity/User";
import { withObfuscatedLocation } from "../lib/geo";
import { logger } from "../lib/logger";
import { badRequest, conflict, forbidden, notFound } from "../lib/errors";
import { NotificationType as N } from "../entity/Notification";
import { scheduleDueSoon } from "../queue/queues";
import { notify } from "./notificationService";
import { afterSettlement, depositSummary, settleDeposit, toPaise } from "./paymentService";
import { transition } from "./requestStateMachine";
import {
    act,
    DAY_MS,
    isOwner,
    isRequester,
    loadRequest,
    notifyOwner,
    notifyRequester,
    refreshReputation,
    requests,
    startOfUtcDay,
    titleOf,
} from "./requestCore";

const MAX_LOAN_DAYS = 90;
const DEFAULT_LOAN_DAYS = 7;

// ---- Create (P4-02) ----
// The deposit is NOT an input: it is the owner's number on the listing, copied onto the request so a later edit
// of the listing cannot change an agreed deal.
export interface CreateRequestInput {
    resourceId: number;
    requested_start?: Date;
    requested_end?: Date;
}

export const createRequest = async (userId: number, input: CreateRequestInput) => {
    const resource = await AppDataSource.getRepository(Resource).findOne({
        where: { id: input.resourceId },
        relations: ["owner"],
    });
    if (!resource || resource.hidden_at) throw notFound("Resource not found");
    if (resource.owner.id === userId) throw badRequest("Cannot request your own resource");
    if (resource.availability !== ResourceAvailability.AVAILABLE) throw conflict("Resource is not available");

    const donation = resource.resource_type === ResourceType.DONATION;
    let start: Date | null = null;
    let end: Date | null = null;
    if (!donation) {
        if (!input.requested_start || !input.requested_end) {
            throw badRequest("Choose the dates you want to borrow this item (requested_start and requested_end)");
        }
        start = startOfUtcDay(input.requested_start);
        end = startOfUtcDay(input.requested_end);
        // One day of slack so users in timezones ahead of UTC can still pick "today".
        if (start.getTime() < startOfUtcDay(new Date()).getTime() - DAY_MS) {
            throw badRequest("The start date cannot be in the past");
        }
        const days = Math.round((end.getTime() - start.getTime()) / DAY_MS) + 1;
        const maxDays = resource.lending_duration_days ?? MAX_LOAN_DAYS;
        if (days > maxDays) throw badRequest(`This item can be borrowed for at most ${maxDays} day(s)`);
    }

    const duplicate = await requests().findOne({
        where: { resource: { id: resource.id }, requester: { id: userId }, status: RequestStatus.PENDING },
    });
    if (duplicate) throw conflict("You already have a pending request for this resource");

    const deposit = !donation && toPaise(resource.security_deposit_amount) > 0 ? Number(resource.security_deposit_amount) : null;
    const saved = await requests().save(
        requests().create({
            resource: { id: resource.id } as Resource,
            owner: { id: resource.owner.id } as User,
            requester: { id: userId } as User,
            status: RequestStatus.PENDING,
            requested_start: start,
            requested_end: end,
            security_deposit_amount: deposit,
        })
    );
    const requester = await AppDataSource.getRepository(User).findOneBy({ id: userId });
    await notify({
        userId: resource.owner.id,
        type: N.REQUEST_NEW,
        title: `New request for ${resource.title}`,
        body: `${requester?.name ?? "Someone"} would like to ${donation ? "take" : "borrow"} "${resource.title}"${deposit ? ` (₹${deposit} deposit)` : ""}. Open your dashboard to approve or decline.`,
        requestId: saved.id,
    });
    return saved;
};

// Owner approves a pending request. Exactly one request per item can win (P4-03).
export const approveRequest = async (userId: number, requestId: number) => {
    const supersededIds: number[] = [];
    const result = await act(userId, requestId, "approve", async ({ em, request, resource, next }) => {
        if (resource.deleted_at) throw conflict("This item has been removed");
        if (resource.availability !== ResourceAvailability.AVAILABLE) throw conflict("This item is no longer available");
        // The listing may have switched between loan and donation since the request was made.
        const isDonation = resource.resource_type === ResourceType.DONATION;
        if (isDonation !== (request.requested_start === null)) {
            throw conflict("This listing changed after the request was made. Decline it and ask the borrower to request again.");
        }

        request.status = next();
        request.approved_at = new Date();
        await em.save(request);
        await em.update(Resource, { id: resource.id }, { availability: ResourceAvailability.RESERVED });
        // Everyone else waiting for this item is told it went elsewhere.
        const res = await em
            .createQueryBuilder()
            .update(Request)
            .set({ status: RequestStatus.SUPERSEDED })
            .where('"resourceId" = :rid AND status = :s AND id <> :id', {
                rid: resource.id,
                s: RequestStatus.PENDING,
                id: request.id,
            })
            .returning("id")
            .execute();
        supersededIds.push(...(res.raw as { id: number }[]).map((x) => x.id));
    });
    const deposit = Number(result.security_deposit_amount ?? 0);
    await notifyRequester(
        result,
        N.REQUEST_APPROVED,
        `Request approved: ${titleOf(result)}`,
        `${result.resource.owner.name} approved your request for "${titleOf(result)}". ${deposit ? `Pay the ₹${deposit} refundable deposit to secure it, then ` : ""}Open your dashboard to see the exact pickup spot.`
    );
    if (supersededIds.length) {
        const others = await requests().find({ where: { id: In(supersededIds) }, relations: ["resource", "requester"] });
        await Promise.all(
            others.map((o) =>
                notify({
                    userId: o.requester.id,
                    type: N.REQUEST_SUPERSEDED,
                    title: `Item went to someone else: ${o.resource.title}`,
                    body: `"${o.resource.title}" was approved for another borrower. You can ask again if it becomes available.`,
                    requestId: o.id,
                })
            )
        );
    }
    return result;
};

export const rejectRequest = async (userId: number, requestId: number) => {
    const r = await act(userId, requestId, "reject", async ({ em, request, next }) => {
        request.status = next();
        await em.save(request);
    });
    await notifyRequester(r, N.REQUEST_REJECTED, `Request declined: ${titleOf(r)}`, `${r.resource.owner.name} declined your request for "${titleOf(r)}".`);
    return r;
};

// Requester withdraws (PENDING or APPROVED); the owner may also cancel an APPROVED request.
// Cancelling always returns a paid deposit in full: nothing was handed over, so nobody lost anything.
export const cancelRequest = async (userId: number, requestId: number) => {
    let paymentId: number | null = null;
    const r = await act(userId, requestId, "cancel", async ({ em, request, resource, next }) => {
        const wasApproved = request.status === RequestStatus.APPROVED;
        request.status = next();
        await em.save(request);
        paymentId = (await settleDeposit(em, request.id, 0))?.id ?? null;
        if (wasApproved && resource.availability === ResourceAvailability.RESERVED) {
            await em.update(Resource, { id: resource.id }, { availability: ResourceAvailability.AVAILABLE });
        }
    });
    if (paymentId !== null) await afterSettlement(paymentId);
    const byOwner = isOwner(r, userId);
    const title = `Request cancelled: ${titleOf(r)}`;
    if (byOwner) {
        await notifyRequester(r, N.REQUEST_CANCELLED, title, `${r.resource.owner.name} cancelled the approved request for "${titleOf(r)}".`);
    } else {
        await notifyOwner(r, N.REQUEST_CANCELLED, title, `${r.requester.name} cancelled their request for "${titleOf(r)}".`);
    }
    return r;
};

// Owner confirms the handover. Loans become ACTIVE with a due date; donations are done (P4-04).
export const pickupRequest = async (userId: number, requestId: number) => {
    const r = await act(userId, requestId, "pickup", async ({ em, request, resource, actor }) => {
        if (Number(request.security_deposit_amount) > 0 && !request.deposit_paid) {
            throw conflict("The borrower has not paid the deposit yet");
        }
        const now = new Date();
        request.picked_up_at = now;

        if (resource.resource_type === ResourceType.DONATION) {
            request.status = transition("pickup_donation", actor, request.status);
            await em.save(request);
            // Given away: the item leaves the listings.
            await em.update(Resource, { id: resource.id }, { availability: ResourceAvailability.UNAVAILABLE });
            return;
        }

        request.status = transition("pickup", actor, request.status);
        const lastDay = request.requested_end ?? new Date(now.getTime() + (resource.lending_duration_days ?? DEFAULT_LOAN_DAYS) * DAY_MS);
        request.due_date = new Date(startOfUtcDay(lastDay).getTime() + DAY_MS - 1); // end of the last day
        await em.save(request);
        await em.update(Resource, { id: resource.id }, { availability: ResourceAvailability.BORROWED });
    });
    if (r.status === RequestStatus.COMPLETED) {
        await refreshReputation(r);
        await notifyRequester(r, N.PICKUP_CONFIRMED, `Handed over: ${titleOf(r)}`, `${r.resource.owner.name} confirmed the handover of "${titleOf(r)}". Enjoy it!`);
    } else {
        await notifyRequester(
            r,
            N.PICKUP_CONFIRMED,
            `Pickup confirmed: ${titleOf(r)}`,
            `${r.resource.owner.name} confirmed you have "${titleOf(r)}". Please return it by ${r.due_date?.toISOString().slice(0, 10)}.`
        );
        if (r.due_date) await scheduleDueSoon(r.id, r.due_date);
    }
    return r;
};

// Requester hands the item back.
export const returnResource = async (userId: number, requestId: number) => {
    const r = await act(userId, requestId, "return", async ({ em, request, next }) => {
        request.status = next();
        request.returned_at = new Date();
        await em.save(request);
    });
    await notifyOwner(
        r,
        N.RETURN_SUBMITTED,
        `Returned: ${titleOf(r)}`,
        `${r.requester.name} says "${titleOf(r)}" has been returned. Please confirm it or report an issue within 3 days, otherwise it completes automatically and the deposit goes back to them.`
    );
    return r;
};

// Owner confirms the return is fine: the exchange completes and the deposit goes back to the borrower in full.
// (Reporting a problem instead is a dispute: see disputeService.)
export const confirmReturn = async (userId: number, requestId: number) => {
    let paymentId: number | null = null;
    const request = await act(userId, requestId, "confirm_return", async ({ em, request, resource, next }) => {
        request.status = next();
        await em.save(request);
        paymentId = (await settleDeposit(em, request.id, 0))?.id ?? null;
        await em.update(Resource, { id: resource.id }, { availability: ResourceAvailability.AVAILABLE });
    });
    if (paymentId !== null) await afterSettlement(paymentId);
    await refreshReputation(request);
    await notifyRequester(request, N.RETURN_CONFIRMED, `Exchange completed: ${titleOf(request)}`, `${request.resource.owner.name} confirmed the return of "${titleOf(request)}". Thank you!`);
    return {
        message: depositSummary(request)
            ? "Return confirmed. The deposit is being refunded to the borrower."
            : "Return confirmed.",
        request,
    };
};

// ---- Overdue sweep (P4-05) ----
// Flags live loans past their due date. Idempotent; called by the reminder sweep (services/reminderService.ts),
// which notifies both parties for the returned ids.
export const markOverdueRequests = async (now: Date = new Date()): Promise<number[]> => {
    const rows: { id: number }[] = await requests()
        .createQueryBuilder()
        .update(Request)
        .set({ status: transition("mark_overdue", "system", RequestStatus.ACTIVE) })
        .where("status = :active AND due_date < :now", { active: RequestStatus.ACTIVE, now })
        .returning("id")
        .execute()
        .then((res) => res.raw);
    if (rows.length) logger.info({ count: rows.length }, "Flagged overdue requests");
    return rows.map((r) => r.id);
};

// ---- Reads ----
// Exact pickup location is revealed to the borrower only while the request is approved or later (P3-03/P4-06).
const LOCATION_HIDDEN: RequestStatus[] = [
    RequestStatus.PENDING,
    RequestStatus.REJECTED,
    RequestStatus.CANCELLED,
    RequestStatus.SUPERSEDED,
    RequestStatus.EXPIRED,
];

// Counterparties see each other's public profile only: never email, phone or home location.
const publicUser = (u: User) => ({
    id: u.id,
    name: u.name,
    reputation: u.reputation_score,
    verification_status: u.verification_status,
});

// What a party of the exchange may see (P8-02): public profiles only, exact location per LOCATION_HIDDEN, and the
// deposit as a summary (never payment-provider ids). Every request returned by the API goes through this.
export const toViewerRequest = (r: Request, viewerId: number) => {
    const mine = r.resource.owner.id === viewerId;
    const resource = !mine && LOCATION_HIDDEN.includes(r.status) ? withObfuscatedLocation(r.resource) : r.resource;
    const { owner: _owner, payments: _payments, ...rest } = r;
    return {
        ...rest,
        deposit: depositSummary(r),
        requester: publicUser(r.requester),
        resource: { ...resource, owner: publicUser(r.resource.owner) },
    };
};

export const getRequestForViewer = async (userId: number, requestId: number) => {
    const r = await loadRequest(requestId);
    if (!isOwner(r, userId) && !isRequester(r, userId)) throw forbidden("You are not part of this exchange");
    return toViewerRequest(r, userId);
};

export const listForUser = async (userId: number) => {
    const rows = await requests().find({
        where: [{ requester: { id: userId } }, { owner: { id: userId } }],
        relations: ["resource", "resource.owner", "requester", "payments"],
        withDeleted: true, // history keeps showing items their owner later removed
        order: { created_at: "DESC" },
    });
    return rows.map((r) => toViewerRequest(r, userId));
};

// Chat access: the two parties; admins only once the exchange is in dispute (or was resolved).
export const assertChatAccess = async (user: { id: number; role: UserRole }, requestId: number): Promise<Request> => {
    const r = await loadRequest(requestId);
    if (isOwner(r, user.id) || isRequester(r, user.id)) return r;
    const adminVisible = [
        RequestStatus.DISPUTED,
        RequestStatus.RESOLVED_REFUNDED,
        RequestStatus.RESOLVED_PAID_TO_OWNER,
    ].includes(r.status);
    if (user.role === UserRole.ADMIN && adminVisible) return r;
    throw forbidden("You are not part of this exchange");
};
