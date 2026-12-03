import { EntityManager, In } from "typeorm";
import { AppDataSource } from "../data-source";
import { Request, RequestStatus } from "../entity/Request";
import { Resource, ResourceAvailability, ResourceType } from "../entity/Resource";
import { Dispute } from "../entity/Dispute";
import { User, UserRole } from "../entity/User";
import { withObfuscatedLocation } from "../lib/geo";
import { logger } from "../lib/logger";
import { badRequest, conflict, forbidden, notFound } from "../lib/errors";
import { NotificationType as N } from "../entity/Notification";
import { enqueueReputation, scheduleDueSoon } from "../queue/queues";
import { notify } from "./notificationService";
import { invalidateDiscovery } from "./discoveryCache";
import { Action, Actor, transition } from "./requestStateMachine";

const requests = () => AppDataSource.getRepository(Request);

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_LOAN_DAYS = 90;
const DEFAULT_LOAN_DAYS = 7;

const loadRequest = async (id: number): Promise<Request> => {
    const r = await requests().findOne({
        where: { id },
        relations: ["resource", "resource.owner", "requester"],
        withDeleted: true, // history keeps showing items their owner later removed
    });
    if (!r) throw notFound("Request not found");
    return r;
};

const isOwner = (r: Request, userId: number) => r.resource.owner.id === userId;
const isRequester = (r: Request, userId: number) => r.requester.id === userId;

// A finished exchange changes both parties' completion counts (P6-02).
const refreshReputation = (r: Request) =>
    Promise.all([enqueueReputation(r.requester.id), enqueueReputation(r.resource.owner.id)]);

// ---- Notifications (P5-04) ----
// Emitted after the transaction commits. `notify` never throws, so a notification problem cannot undo an action.
const titleOf = (r: Request) => r.resource.title;
const notifyRequester = (r: Request, type: N, title: string, body: string) =>
    notify({ userId: r.requester.id, type, title, body, requestId: r.id });
const notifyOwner = (r: Request, type: N, title: string, body: string) =>
    notify({ userId: r.resource.owner.id, type, title, body, requestId: r.id });

const startOfUtcDay = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));

// ---- Create (P4-02) ----
export interface CreateRequestInput {
    resourceId: number;
    requested_start?: Date;
    requested_end?: Date;
    security_deposit_amount?: number;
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

    const saved = await requests().save(
        requests().create({
            resource: { id: resource.id } as Resource,
            owner: { id: resource.owner.id } as User,
            requester: { id: userId } as User,
            status: RequestStatus.PENDING,
            requested_start: start,
            requested_end: end,
            security_deposit_amount: input.security_deposit_amount || null,
        })
    );
    const requester = await AppDataSource.getRepository(User).findOneBy({ id: userId });
    await notify({
        userId: resource.owner.id,
        type: N.REQUEST_NEW,
        title: `New request for ${resource.title}`,
        body: `${requester?.name ?? "Someone"} would like to ${donation ? "take" : "borrow"} "${resource.title}". Open your dashboard to approve or decline.`,
        requestId: saved.id,
    });
    return saved;
};

// ---- Locking helpers (P4-03) ----
// Always lock the resource row first, then the request row, so concurrent actions on one item serialise
// and can never deadlock on each other.
const lockResource = async (em: EntityManager, id: number): Promise<Resource> => {
    const resource = await em
        .createQueryBuilder(Resource, "r")
        .setLock("pessimistic_write")
        .where("r.id = :id", { id })
        .withDeleted()
        .getOne();
    if (!resource) throw notFound("Resource not found");
    return resource;
};

const lockRequest = async (em: EntityManager, id: number): Promise<Request> => {
    const r = await em.createQueryBuilder(Request, "q").setLock("pessimistic_write").where("q.id = :id", { id }).getOne();
    if (!r) throw notFound("Request not found");
    return r;
};

type Role = "owner" | "requester";

// Runs one lifecycle action inside a transaction: authorise, lock, re-check the state under the lock, apply.
const act = async (
    userId: number,
    requestId: number,
    action: Action,
    apply: (ctx: { em: EntityManager; request: Request; resource: Resource; actor: Actor; next: (a?: Action) => RequestStatus }) => Promise<void>
): Promise<Request> => {
    const loaded = await loadRequest(requestId);
    const actor: Role | null = isOwner(loaded, userId) ? "owner" : isRequester(loaded, userId) ? "requester" : null;
    if (!actor) throw forbidden("You are not part of this exchange");

    await AppDataSource.transaction(async (em) => {
        const resource = await lockResource(em, loaded.resource.id);
        const request = await lockRequest(em, requestId);
        const next = (a: Action = action) => transition(a, actor, request.status);
        next(); // validates actor + current state against the table before any write
        await apply({ em, request, resource, actor, next });
    });
    await invalidateDiscovery(`request.${action}`); // availability may have changed
    return loadRequest(requestId);
};

// Owner approves a pending request. Exactly one request per item can win (P4-03).
export const approveRequest = async (userId: number, requestId: number) => {
    const supersededIds: number[] = [];
    const result = await act(userId, requestId, "approve", async ({ em, request, resource, next }) => {
        if (resource.deleted_at) throw conflict("This item has been removed");
        if (resource.availability !== ResourceAvailability.AVAILABLE) throw conflict("This item is no longer available");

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
    await notifyRequester(
        result,
        N.REQUEST_APPROVED,
        `Request approved: ${titleOf(result)}`,
        `${result.resource.owner.name} approved your request for "${titleOf(result)}". Open your dashboard to see the exact pickup spot.`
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
export const cancelRequest = async (userId: number, requestId: number) => {
    const r = await act(userId, requestId, "cancel", async ({ em, request, resource, next }) => {
        const wasApproved = request.status === RequestStatus.APPROVED;
        request.status = next();
        if (request.deposit_paid) request.deposit_paid = false; // mock deposit goes back
        await em.save(request);
        if (wasApproved && resource.availability === ResourceAvailability.RESERVED) {
            await em.update(Resource, { id: resource.id }, { availability: ResourceAvailability.AVAILABLE });
        }
    });
    const byOwner = isOwner(r, userId);
    const title = `Request cancelled: ${titleOf(r)}`;
    if (byOwner) {
        await notifyRequester(r, N.REQUEST_CANCELLED, title, `${r.resource.owner.name} cancelled the approved request for "${titleOf(r)}".`);
    } else {
        await notifyOwner(r, N.REQUEST_CANCELLED, title, `${r.requester.name} cancelled their request for "${titleOf(r)}".`);
    }
    return r;
};

export const assertPayableDeposit = async (userId: number, requestId: number) => {
    const r = await loadRequest(requestId);
    if (!isRequester(r, userId)) throw forbidden("Only the requester can pay the deposit");
    if (r.status !== RequestStatus.APPROVED) throw conflict(`Request is ${r.status}; the deposit is paid once it is APPROVED`);
    if (!Number(r.security_deposit_amount)) throw badRequest("This request has no deposit");
    if (r.deposit_paid) throw conflict("Deposit already paid");
    return r;
};

// Requester pays the optional deposit once approved.
export const payDeposit = async (userId: number, requestId: number) => {
    const r = await assertPayableDeposit(userId, requestId);
    r.deposit_paid = true;
    const saved = await requests().save(r);
    await notifyOwner(r, N.DEPOSIT_PAID, `Deposit paid: ${titleOf(r)}`, `${r.requester.name} paid the deposit for "${titleOf(r)}". You can confirm the pickup when you hand it over.`);
    return saved;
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
    await notifyOwner(r, N.RETURN_SUBMITTED, `Returned: ${titleOf(r)}`, `${r.requester.name} says "${titleOf(r)}" has been returned. Please confirm it or report an issue.`);
    return r;
};

// Owner confirms the return is fine, or raises a dispute.
export const ownerReviewReturn = async (userId: number, requestId: number, isOk: boolean, reason?: string) => {
    const action: Action = isOk ? "confirm_return" : "report_issue";
    const request = await act(userId, requestId, action, async ({ em, request, resource, next }) => {
        request.status = next();
        await em.save(request);
        if (isOk) {
            await em.update(Resource, { id: resource.id }, { availability: ResourceAvailability.AVAILABLE });
        } else {
            await em.save(
                em.create(Dispute, {
                    request: { id: request.id } as Request,
                    raised_by: { id: userId } as User,
                    reason: reason || "Item damaged or missing",
                })
            );
        }
    });
    if (isOk) {
        await refreshReputation(request);
        await notifyRequester(request, N.RETURN_CONFIRMED, `Exchange completed: ${titleOf(request)}`, `${request.resource.owner.name} confirmed the return of "${titleOf(request)}". Thank you!`);
    } else {
        await notifyRequester(request, N.DISPUTE_OPENED, `Issue reported: ${titleOf(request)}`, `${request.resource.owner.name} reported a problem with the return of "${titleOf(request)}". An admin will review it.`);
    }
    return {
        message: isOk ? "Returned OK. Deposit refunded to requester." : "Ticket raised. Admin will review.",
        request,
    };
};

export const resolveDispute = async (disputeId: number, refundRequester: boolean, adminNotes?: string) => {
    const dispute = await AppDataSource.getRepository(Dispute).findOne({
        where: { id: disputeId },
        relations: ["request", "request.resource"],
        withDeleted: true,
    });
    if (!dispute) throw notFound("Dispute not found");
    if (dispute.status !== "OPEN") throw conflict("Dispute is already resolved");

    const result = await AppDataSource.transaction(async (em) => {
        const resource = await lockResource(em, dispute.request.resource.id);
        const r = await lockRequest(em, dispute.request.id);
        r.status = transition(refundRequester ? "resolve_refund" : "resolve_to_owner", "admin", r.status);
        await em.save(r);

        dispute.status = "RESOLVED";
        dispute.admin_notes = adminNotes ?? "";
        await em.save(dispute);

        await em.update(
            Resource,
            { id: resource.id },
            { availability: refundRequester ? ResourceAvailability.AVAILABLE : ResourceAvailability.UNAVAILABLE }
        );
        return { message: "Dispute resolved", dispute };
    });
    await invalidateDiscovery("dispute.resolve");
    const r = await loadRequest(dispute.request.id);
    await refreshReputation(r);
    const outcome = refundRequester ? "in favour of the borrower" : "in favour of the owner";
    const body = `An admin resolved the dispute over "${titleOf(r)}" ${outcome}.`;
    await Promise.all([
        notifyRequester(r, N.DISPUTE_RESOLVED, `Dispute resolved: ${titleOf(r)}`, body),
        notifyOwner(r, N.DISPUTE_RESOLVED, `Dispute resolved: ${titleOf(r)}`, body),
    ]);
    return result;
};

// ---- Overdue sweep (P4-05) ----
// Flags live loans past their due date. Idempotent; called by the Phase 5 reminder sweep (services/reminderService.ts),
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
];

// Counterparties see each other's public profile only: never email, phone or home location.
const publicUser = (u: User) => ({
    id: u.id,
    name: u.name,
    reputation: u.reputation_score,
    verification_status: u.verification_status,
});

// What a party of the exchange may see (P8-02): public profiles only, exact location per LOCATION_HIDDEN.
// Every request returned by the API goes through this, including lifecycle action responses.
export const toViewerRequest = (r: Request, viewerId: number) => {
    const mine = r.resource.owner.id === viewerId;
    const resource = !mine && LOCATION_HIDDEN.includes(r.status) ? withObfuscatedLocation(r.resource) : r.resource;
    const { owner: _owner, ...rest } = r;
    return {
        ...rest,
        requester: publicUser(r.requester),
        resource: { ...resource, owner: publicUser(r.resource.owner) },
    };
};

export const listForUser = async (userId: number) => {
    const rows = await requests().find({
        where: [{ requester: { id: userId } }, { owner: { id: userId } }],
        relations: ["resource", "resource.owner", "requester"],
        withDeleted: true, // history keeps showing items their owner later removed
        order: { created_at: "DESC" },
    });
    return rows.map((r) => toViewerRequest(r, userId));
};

export const listDisputes = () =>
    AppDataSource.getRepository(Dispute).find({
        relations: ["request", "request.resource", "request.requester", "raised_by"],
        withDeleted: true,
        order: { created_at: "DESC" },
    });

// Chat access: the two parties (once the request is decided); admins only once the exchange is in dispute.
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
