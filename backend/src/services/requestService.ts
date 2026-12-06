import { In } from "typeorm";
import { AppDataSource } from "../data-source";
import { Request, RequestStatus } from "../entity/Request";
import { Resource, ResourceAvailability, ResourceType } from "../entity/Resource";
import { env } from "../config/env";
import { User, UserRole } from "../entity/User";
import { withObfuscatedLocation } from "../lib/geo";
import { logger } from "../lib/logger";
import { imageStorage } from "./imageStorage";
import { badRequest, conflict, forbidden, notFound } from "../lib/errors";
import { NotificationType as N } from "../entity/Notification";
import { scheduleDueSoon } from "../queue/queues";
import { notify } from "./notificationService";
import { afterSettlement, depositSummary, settleDeposit, toPaise } from "./paymentService";
import { transition } from "./requestStateMachine";
import {
    act,
    ActContext,
    DAY_MS,
    HOUR_MS,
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
    const r = await act(userId, requestId, "cancel", async ({ em, request, resource, actor, next }) => {
        // A borrower who has paid cannot walk away with the item and take the deposit back: once the pickup date has
        // started, or once they said they received it, only the owner (or the timeout) can cancel.
        if (actor === "requester" && request.status === RequestStatus.APPROVED) {
            const claimedReceipt = !!request.borrower_confirmed_pickup_at && !request.pickup_denied_at;
            const pickupStarted = !!request.requested_start && Date.now() >= request.requested_start.getTime();
            if (claimedReceipt || (request.deposit_paid && pickupStarted)) {
                throw conflict("The pickup date has started, so only the owner can cancel now. Please ask them in the chat.");
            }
        }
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

// The handover itself: loans become ACTIVE with a due date, donations are done (P4-04). Shared by the owner's
// confirmation and by the sweep (a borrower's "I received it" that the owner did not object to).
export const applyPickup = async ({ em, request, resource, actor }: ActContext) => {
    if (Number(request.security_deposit_amount) > 0 && !request.deposit_paid) {
        throw conflict("The borrower has not paid the deposit yet");
    }
    const auto = actor === "system";
    const now = new Date();
    request.picked_up_at = now;

    if (resource.resource_type === ResourceType.DONATION) {
        request.status = transition(auto ? "auto_pickup_donation" : "pickup_donation", actor, request.status);
        await em.save(request);
        // Given away: the item leaves the listings.
        await em.update(Resource, { id: resource.id }, { availability: ResourceAvailability.UNAVAILABLE });
        return;
    }

    request.status = transition(auto ? "auto_pickup" : "pickup", actor, request.status);
    const lastDay = request.requested_end ?? new Date(now.getTime() + (resource.lending_duration_days ?? DEFAULT_LOAN_DAYS) * DAY_MS);
    request.due_date = new Date(startOfUtcDay(lastDay).getTime() + DAY_MS - 1); // end of the last day
    await em.save(request);
    await em.update(Resource, { id: resource.id }, { availability: ResourceAvailability.BORROWED });
};

// After the handover commits: reputation (donations finish here), notices and the due-soon reminder.
export const afterPickup = async (r: Request, auto = false) => {
    if (r.status === RequestStatus.COMPLETED) {
        await refreshReputation(r);
        await notifyRequester(r, N.PICKUP_CONFIRMED, `Handed over: ${titleOf(r)}`, `${r.resource.owner.name} confirmed the handover of "${titleOf(r)}". Enjoy it!`);
    } else {
        await notifyRequester(
            r,
            N.PICKUP_CONFIRMED,
            `Pickup confirmed: ${titleOf(r)}`,
            `${auto ? `You confirmed you have "${titleOf(r)}" and ${r.resource.owner.name} did not object, so the loan is now active.` : `${r.resource.owner.name} confirmed you have "${titleOf(r)}".`} Please return it by ${r.due_date?.toISOString().slice(0, 10)}.`,
            auto ? `autopickup:${r.id}:borrower` : undefined
        );
        if (r.due_date) await scheduleDueSoon(r.id, r.due_date);
    }
    if (auto) {
        await notifyOwner(
            r,
            N.PICKUP_CONFIRMED,
            `Handover counted: ${titleOf(r)}`,
            `${r.requester.name} said they received "${titleOf(r)}" and you did not object within ${env.PICKUP_CONFIRM_WINDOW_HOURS} hours, so the handover was recorded.`,
            `autopickup:${r.id}:owner`
        );
    }
};

// Owner confirms the handover.
export const pickupRequest = async (userId: number, requestId: number) => {
    const r = await act(userId, requestId, "pickup", applyPickup);
    await afterPickup(r);
    return r;
};

// Borrower says "I have the item". It does not start the loan by itself: the owner can confirm right away, or object
// within PICKUP_CONFIRM_WINDOW_HOURS. If they do neither, the sweep records the handover (lifecycleService).
export const confirmReceived = async (userId: number, requestId: number) => {
    const r = await act(userId, requestId, "confirm_received", async ({ em, request }) => {
        if (Number(request.security_deposit_amount) > 0 && !request.deposit_paid) throw conflict("Pay the deposit first");
        if (request.pickup_denied_at) {
            throw conflict("The owner says the handover has not happened. Please sort it out with them in the chat.");
        }
        if (request.borrower_confirmed_pickup_at) throw conflict("You already confirmed that you received the item");
        request.borrower_confirmed_pickup_at = new Date();
        await em.save(request);
    });
    await notifyOwner(
        r,
        N.HANDOVER_CLAIMED,
        `${r.requester.name} says they have the item: ${titleOf(r)}`,
        `${r.requester.name} confirmed they received "${titleOf(r)}". Confirm the pickup, or tell us it has not happened within ${env.PICKUP_CONFIRM_WINDOW_HOURS} hours; otherwise the handover is recorded automatically.`,
        `handover_claim:${r.id}`
    );
    return r;
};

// Owner objects: "that did not happen". The borrower's claim then no longer starts the loan.
export const denyReceived = async (userId: number, requestId: number) => {
    const r = await act(userId, requestId, "deny_received", async ({ em, request }) => {
        if (!request.borrower_confirmed_pickup_at) throw conflict("The borrower has not said they received the item");
        if (request.pickup_denied_at) throw conflict("You already objected");
        request.pickup_denied_at = new Date();
        await em.save(request);
    });
    await notifyRequester(
        r,
        N.HANDOVER_DISPUTED,
        `The owner says the handover has not happened: ${titleOf(r)}`,
        `${r.resource.owner.name} says "${titleOf(r)}" was not handed over. Please talk it through in the chat. If nothing is handed over the request is cancelled automatically and your deposit refunded.`
    );
    return r;
};

// Owner reports that the borrower never collected the item. This is the owner's decision (the timeout sweep only
// cancels, it never accuses). The exchange is cancelled and the deposit goes back in full: nothing changed hands.
// `penalize` is a separate, explicit choice: only then does the borrower's reputation drop. Reporting alone never does.
export const reportNoShow = async (userId: number, requestId: number, input: { penalize: boolean }) => {
    let paymentId: number | null = null;
    const r = await act(userId, requestId, "report_no_show", async ({ em, request, resource, next }) => {
        if (request.borrower_confirmed_pickup_at && !request.pickup_denied_at) {
            throw conflict("The borrower says they received the item. If that is not true, tell us the handover has not happened first.");
        }
        // Not before the pickup day is over: the borrower may still turn up on the day itself.
        const since = request.requested_start ?? request.approved_at;
        const earliest = since ? since.getTime() + env.NO_SHOW_REPORT_AFTER_HOURS * HOUR_MS : Infinity;
        if (Date.now() < earliest) {
            throw conflict(`You can report a no-show ${env.NO_SHOW_REPORT_AFTER_HOURS} hours after the pickup date has started`);
        }
        request.status = next();
        request.status_reason = "The borrower did not collect the item";
        request.no_show_reported_at = new Date();
        request.no_show_penalty = input.penalize;
        await em.save(request);
        paymentId = (await settleDeposit(em, request.id, 0))?.id ?? null; // full refund
        if (resource.availability === ResourceAvailability.RESERVED) {
            await em.update(Resource, { id: resource.id }, { availability: ResourceAvailability.AVAILABLE });
        }
    });
    if (paymentId !== null) await afterSettlement(paymentId);
    if (input.penalize) await refreshReputation(r);
    await notifyRequester(
        r,
        N.NO_SHOW_REPORTED,
        `Marked as not collected: ${titleOf(r)}`,
        `${r.resource.owner.name} reported that "${titleOf(r)}" was not collected, so the request was cancelled.${paymentId !== null ? " Your deposit is being refunded in full." : ""}${
            input.penalize ? " The owner also chose to lower your reputation score for this." : ""
        } If this is a mistake, please contact support.`
    );
    return r;
};

// Requester hands the item back. This is the borrower's own claim, so it has to leave something behind: when a deposit
// is held, at least one photo is required, and the owner sees it. (Nothing here refunds anything: only the owner's
// confirmation does, or, after a long silence, the sweep: see OWNER_REVIEW_MAX_DAYS.)
const MAX_RETURN_PHOTOS = 3;
export const returnResource = async (userId: number, requestId: number, input: { evidenceBase64?: string[] } = {}) => {
    const photos = (input.evidenceBase64 ?? []).slice(0, MAX_RETURN_PHOTOS);
    const r = await act(userId, requestId, "return", async ({ em, request, next }) => {
        if (request.deposit_paid && photos.length === 0) {
            throw badRequest("Add at least one photo of the item you are handing back");
        }
        const urls: string[] = [];
        for (const img of photos) urls.push(await imageStorage.saveBase64(img));
        request.status = next();
        request.returned_at = new Date();
        request.return_evidence_urls = urls;
        await em.save(request);
    });
    const held = r.deposit_paid;
    await notifyOwner(
        r,
        N.RETURN_SUBMITTED,
        `Returned: ${titleOf(r)}`,
        held
            ? `${r.requester.name} says "${titleOf(r)}" has been returned and attached photos. Please check you really have it, then confirm it or report an issue. Their deposit is only released when you confirm, or automatically after ${env.OWNER_REVIEW_MAX_DAYS} days if you do not respond.`
            : `${r.requester.name} says "${titleOf(r)}" has been returned. Please confirm it or report an issue within ${Math.round(env.OWNER_REVIEW_WINDOW_HOURS / 24)} days, otherwise it completes automatically.`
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
// Exact pickup location and lender contact details stay hidden until the request is approved.
const LOCATION_HIDDEN: RequestStatus[] = [
    RequestStatus.PENDING,
    RequestStatus.REJECTED,
    RequestStatus.CANCELLED,
    RequestStatus.SUPERSEDED,
    RequestStatus.EXPIRED,
];

// Counterparties normally see public profiles only. Once a borrow/donation request is accepted, the borrower
// may see the lender's email and phone number alongside their reputation so they can coordinate pickup.
const publicUser = (u: User) => ({
    id: u.id,
    name: u.name,
    reputation: u.reputation_score,
    verification_status: u.verification_status,
});

const contactVisible = (r: Request) =>
    !LOCATION_HIDDEN.includes(r.status) || (r.status === RequestStatus.CANCELLED && Boolean(r.approved_at));

export const toViewerRequest = (r: Request, viewerId: number) => {
    const mine = r.resource.owner.id === viewerId;
    const resource = !mine && LOCATION_HIDDEN.includes(r.status) ? withObfuscatedLocation(r.resource) : r.resource;
    const ownerView =
        !mine && contactVisible(r)
            ? { ...publicUser(r.resource.owner), email: r.resource.owner.email, phone: r.resource.owner.phone }
            : publicUser(r.resource.owner);
    const { owner: _owner, payments: _payments, ...rest } = r;
    return {
        ...rest,
        deposit: depositSummary(r),
        requester: publicUser(r.requester),
        resource: { ...resource, owner: ownerView },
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
