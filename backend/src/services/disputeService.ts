import { env } from "../config/env";
import { AppDataSource } from "../data-source";
import { Dispute, DisputeKind, DisputeResolution } from "../entity/Dispute";
import { NotificationType as N } from "../entity/Notification";
import { Request, RequestStatus } from "../entity/Request";
import { Resource, ResourceAvailability } from "../entity/Resource";
import { User } from "../entity/User";
import { badRequest, conflict, forbidden, notFound } from "../lib/errors";
import { afterSettlement, depositSummary, settleDeposit } from "./paymentService";
import { imageStorage } from "./imageStorage";
import {
    act,
    DAY_MS,
    HOUR_MS,
    isOwner,
    isRequester,
    loadRequest,
    notifyOwner,
    notifyRequester,
    refreshReputation,
    runLocked,
    titleOf,
} from "./requestCore";
import { Actor } from "./requestStateMachine";

// Disputes: a case between the two parties of an exchange, with a way out that does not need an admin.
//   1. either party opens a case with a reason and photos;
//   2. the other party gets DISPUTE_RESPONSE_HOURS to answer;
//   3. at any time either party can propose how the deposit is split and the other can accept (case closed, no admin);
//   4. otherwise an admin decides once the response window has passed (or the other side has answered).
// A silent party does NOT lose automatically: an admin decides, so a false claim cannot win by default.

const disputes = () => AppDataSource.getRepository(Dispute);

const OWNER_KINDS: DisputeKind[] = [DisputeKind.NON_RETURN, DisputeKind.DAMAGE, DisputeKind.OTHER];
const BORROWER_KINDS: DisputeKind[] = [DisputeKind.NOT_AS_DESCRIBED, DisputeKind.OTHER];
const MAX_EVIDENCE = 3;

const saveEvidence = async (images: string[] | undefined): Promise<string[]> => {
    const list = (images ?? []).slice(0, MAX_EVIDENCE);
    const urls: string[] = [];
    for (const img of list) urls.push(await imageStorage.saveBase64(img));
    return urls;
};

const loadDispute = async (id: number): Promise<Dispute> => {
    const d = await disputes().findOne({
        where: { id },
        relations: ["request", "raised_by", "proposed_by", "resolved_by", "escalated_by"],
        withDeleted: true,
    });
    if (!d) throw notFound("Dispute not found");
    return d;
};

// ---- Open ----

export const openDispute = async (userId: number, requestId: number, input: { kind?: DisputeKind; reason: string; evidenceBase64?: string[] }) => {
    const loaded = await loadRequest(requestId);
    const owner = isOwner(loaded, userId);
    if (!owner && !isRequester(loaded, userId)) throw forbidden("You are not part of this exchange");

    let kind: DisputeKind;
    let action: "claim_non_return" | "report_issue" | "report_issue_borrower";
    if (owner) {
        action = loaded.status === RequestStatus.OVERDUE ? "claim_non_return" : "report_issue";
        kind = action === "claim_non_return" ? DisputeKind.NON_RETURN : input.kind ?? DisputeKind.DAMAGE;
        if (!OWNER_KINDS.includes(kind)) throw badRequest("That reason is for borrowers");
    } else {
        action = "report_issue_borrower";
        kind = input.kind ?? DisputeKind.NOT_AS_DESCRIBED;
        if (!BORROWER_KINDS.includes(kind)) throw badRequest("That reason is for owners");
    }

    let disputeId = 0;
    const request = await act(userId, requestId, action, async ({ em, request, next }) => {
        if (action === "claim_non_return") {
            const claimableAt = (request.due_date?.getTime() ?? 0) + env.NON_RETURN_CLAIM_DAYS * DAY_MS;
            if (Date.now() < claimableAt) {
                throw conflict(`You can claim a non-return once the item is ${env.NON_RETURN_CLAIM_DAYS} days overdue (from ${new Date(claimableAt).toISOString().slice(0, 10)})`);
            }
        }
        request.status = next();
        await em.save(request);
        const saved = await em.save(
            em.create(Dispute, {
                request: { id: request.id } as Request,
                raised_by: { id: userId } as User,
                kind,
                reason: input.reason,
                evidence_urls: await saveEvidence(input.evidenceBase64),
                response_due_at: new Date(Date.now() + env.DISPUTE_RESPONSE_HOURS * HOUR_MS),
            })
        );
        disputeId = saved.id;
    });

    const hours = env.DISPUTE_RESPONSE_HOURS;
    if (owner) {
        await notifyRequester(
            request,
            N.DISPUTE_OPENED,
            `Case opened: ${titleOf(request)}`,
            `${request.resource.owner.name} opened a case about "${titleOf(request)}" (${kindLabel(kind)}). Please respond within ${hours} hours with your side and any photos. You can also propose how the deposit is split.`
        );
    } else {
        await notifyOwner(
            request,
            N.DISPUTE_OPENED,
            `Case opened: ${titleOf(request)}`,
            `${request.requester.name} opened a case about "${titleOf(request)}" (${kindLabel(kind)}). Please respond within ${hours} hours with your side and any photos. You can also propose how the deposit is split.`
        );
    }
    return getDisputeView(userId, disputeId);
};

const kindLabel = (k: DisputeKind) =>
    ({
        [DisputeKind.NON_RETURN]: "item not returned",
        [DisputeKind.DAMAGE]: "damaged or incomplete on return",
        [DisputeKind.NOT_AS_DESCRIBED]: "item not as described",
        [DisputeKind.OTHER]: "other",
    })[k];

// ---- Respond / negotiate ----

const partyOf = (d: Dispute, req: Request, userId: number): "owner" | "requester" => {
    if (isOwner(req, userId)) return "owner";
    if (isRequester(req, userId)) return "requester";
    throw forbidden("You are not part of this case");
};

const openedByRole = (d: Dispute, req: Request): "owner" | "requester" => (d.raised_by.id === req.resource.owner.id ? "owner" : "requester");

const assertOpen = (d: Dispute) => {
    if (d.status !== "OPEN") throw conflict("This case is already resolved");
};

export const respondToDispute = async (userId: number, disputeId: number, input: { text: string; evidenceBase64?: string[] }) => {
    const d = await loadDispute(disputeId);
    const req = await loadRequest(d.request.id);
    const me = partyOf(d, req, userId);
    assertOpen(d);
    if (me === openedByRole(d, req)) throw forbidden("The other party responds to your case");
    if (d.responded_at) throw conflict("You already responded to this case");

    await disputes().update(
        { id: d.id },
        { response_text: input.text, response_evidence_urls: await saveEvidence(input.evidenceBase64), responded_at: new Date() }
    );
    const title = titleOf(req);
    const body = `${me === "owner" ? req.resource.owner.name : req.requester.name} responded to the case about "${title}". You can propose how the deposit is split, or wait for an admin to decide.`;
    await (me === "owner" ? notifyRequester(req, N.DISPUTE_OPENED, `Response received: ${title}`, body) : notifyOwner(req, N.DISPUTE_OPENED, `Response received: ${title}`, body));
    return getDisputeView(userId, d.id);
};

export const proposeSettlement = async (userId: number, disputeId: number, ownerPercent: number) => {
    const d = await loadDispute(disputeId);
    const req = await loadRequest(d.request.id);
    const me = partyOf(d, req, userId);
    assertOpen(d);
    if (d.escalated_at) throw conflict("This case has already been raised to an admin");

    // Countering the other party's standing proposal marks this side as having countered.
    const isCounter = d.proposed_by !== null && d.proposed_by.id !== userId;
    await disputes().update(
        { id: d.id },
        {
            proposed_owner_percent: ownerPercent,
            proposed_by: { id: userId } as User,
            owner_countered: d.owner_countered || (isCounter && me === "owner"),
            borrower_countered: d.borrower_countered || (isCounter && me === "requester"),
        }
    );
    const title = titleOf(req);
    const deposit = depositSummary(req);
    const detail = deposit
        ? `The owner would receive ₹${Math.round((deposit.amount * ownerPercent) / 100)} and ₹${deposit.amount - Math.round((deposit.amount * ownerPercent) / 100)} would go back to the borrower.`
        : ownerPercent > 0
          ? "The case would be closed in the owner's favour."
          : "The case would be closed in the borrower's favour.";
    const body = `${me === "owner" ? req.resource.owner.name : req.requester.name} proposed a settlement for "${title}". ${detail} Open your dashboard to accept or counter-propose.`;
    await (me === "owner"
        ? notifyRequester(req, N.SETTLEMENT_PROPOSED, `Settlement proposed: ${title}`, body)
        : notifyOwner(req, N.SETTLEMENT_PROPOSED, `Settlement proposed: ${title}`, body));
    return getDisputeView(userId, d.id);
};

export const acceptSettlement = async (userId: number, disputeId: number) => {
    const d = await loadDispute(disputeId);
    const req = await loadRequest(d.request.id);
    partyOf(d, req, userId);
    assertOpen(d);
    if (d.escalated_at) throw conflict("This case has already been raised to an admin");
    if (d.proposed_owner_percent === null || !d.proposed_by) throw conflict("Nobody has proposed a settlement yet");
    if (d.proposed_by.id === userId) throw forbidden("The other party has to accept your proposal");
    await finalize(d.id, d.proposed_owner_percent, DisputeResolution.SETTLEMENT, "system", null, undefined);
    return getDisputeView(userId, d.id);
};

export const escalateToAdmin = async (userId: number, disputeId: number) => {
    const d = await loadDispute(disputeId);
    const req = await loadRequest(d.request.id);
    const me = partyOf(d, req, userId);
    assertOpen(d);
    if (d.escalated_at) throw conflict("This case has already been raised to an admin");
    if (!d.owner_countered || !d.borrower_countered) {
        throw conflict("Both sides must counter the split at least once before raising to an admin");
    }

    await disputes().update({ id: d.id }, { escalated_at: new Date(), escalated_by: { id: userId } as User });
    const title = titleOf(req);
    const actorName = me === "owner" ? req.resource.owner.name : req.requester.name;
    const body = `${actorName} raised the case about "${title}" to an admin for review.`;
    await (me === "owner"
        ? notifyRequester(req, N.DISPUTE_OPENED, `Raised to admin: ${title}`, body)
        : notifyOwner(req, N.DISPUTE_OPENED, `Raised to admin: ${title}`, body));
    return getDisputeView(userId, d.id);
};

// ---- Admin ----

// `itemRecovered`: the admin confirms the owner has the item back. Needed to rule a full refund for the borrower when
// the system has no record of a return (see finalize).
export const adminResolve = async (adminId: number, disputeId: number, ownerPercent: number, notes?: string, itemRecovered?: boolean) => {
    const d = await loadDispute(disputeId);
    assertOpen(d);
    // Fairness: the other side gets its response window before anyone rules (unless escalated after negotiation).
    if (!d.escalated_at && d.response_due_at && !d.responded_at && d.response_due_at.getTime() > Date.now()) {
        throw conflict(`The other party has until ${d.response_due_at.toISOString()} to respond`);
    }
    await finalize(d.id, ownerPercent, DisputeResolution.ADMIN, "admin", adminId, notes, itemRecovered);
    return { message: "Dispute resolved", dispute: await loadDispute(d.id) };
};

// Applies a final decision: request status, item availability, the deposit split and both notifications.
const finalize = async (
    disputeId: number,
    ownerPercent: number,
    resolution: DisputeResolution,
    actor: Extract<Actor, "admin" | "system">,
    adminId: number | null,
    notes: string | undefined,
    itemRecovered?: boolean
) => {
    if (!Number.isInteger(ownerPercent) || ownerPercent < 0 || ownerPercent > 100) throw badRequest("Owner share must be a whole number from 0 to 100");
    const d = await loadDispute(disputeId);
    let paymentId: number | null = null;

    const request = await runLocked(actor, d.request.id, ownerPercent === 0 ? "resolve_refund" : "resolve_to_owner", async ({ em, request, resource, next }) => {
        const locked = await em.createQueryBuilder(Dispute, "x").setLock("pessimistic_write").where("x.id = :id", { id: disputeId }).getOne();
        if (!locked || locked.status !== "OPEN") throw conflict("This case is already resolved");

        // A ruling must not hand the borrower a full refund and relist the item while the owner may not have it back.
        // `returned_at` is the borrower's own "I returned it" (or the admin's confirmation below).
        const itemBack = request.returned_at !== null || itemRecovered === true;
        if (resolution === DisputeResolution.ADMIN && ownerPercent === 0 && !itemBack) {
            throw conflict(
                "The borrower has no recorded return of this item. Confirm the owner has it back, or award the owner part or all of the deposit."
            );
        }
        if (request.returned_at === null && itemRecovered === true) request.returned_at = new Date();

        request.status = next();
        await em.save(request);
        locked.status = "RESOLVED";
        locked.resolution = resolution;
        locked.resolved_owner_percent = ownerPercent;
        locked.resolved_at = new Date();
        locked.resolved_by = adminId ? ({ id: adminId } as User) : null;
        locked.admin_notes = notes ?? (resolution === DisputeResolution.SETTLEMENT ? "Settled by the parties" : "");
        await em.save(locked);

        paymentId = (await settleDeposit(em, request.id, ownerPercent))?.id ?? null;
        // Only an item that is known to be back, with nothing owed for it, goes straight back on the listings.
        // Anything else stays off until the owner resumes it themselves.
        await em.update(Resource, { id: resource.id }, { availability: ownerPercent === 0 && itemBack ? ResourceAvailability.AVAILABLE : ResourceAvailability.UNAVAILABLE });
    });

    if (paymentId !== null) await afterSettlement(paymentId);
    await refreshReputation(request);
    const outcome =
        ownerPercent === 0 ? "in favour of the borrower" : ownerPercent === 100 ? "in favour of the owner" : `with a split (${ownerPercent}% to the owner)`;
    const how = resolution === DisputeResolution.SETTLEMENT ? "was settled by both parties" : "was decided by an admin";
    const body = `The case about "${titleOf(request)}" ${how}, ${outcome}.${notes ? ` Admin note: ${notes}` : ""}`;
    await Promise.all([
        notifyRequester(request, N.DISPUTE_RESOLVED, `Case resolved: ${titleOf(request)}`, body),
        notifyOwner(request, N.DISPUTE_RESOLVED, `Case resolved: ${titleOf(request)}`, body),
    ]);
};

// ---- Views ----

const withEvidence = (d: Dispute) => ({
    id: d.id,
    kind: d.kind,
    reason: d.reason,
    evidence_urls: d.evidence_urls,
    status: d.status,
    created_at: d.created_at,
    response_due_at: d.response_due_at,
    response_text: d.response_text,
    response_evidence_urls: d.response_evidence_urls,
    responded_at: d.responded_at,
    proposed_owner_percent: d.proposed_owner_percent,
    proposed_by_id: d.proposed_by?.id ?? null,
    owner_countered: d.owner_countered,
    borrower_countered: d.borrower_countered,
    escalated_at: d.escalated_at,
    escalated_by_id: d.escalated_by?.id ?? null,
    resolved_owner_percent: d.resolved_owner_percent,
    resolution: d.resolution,
    resolved_at: d.resolved_at,
    admin_notes: d.admin_notes,
});

// What a party sees: the case, and what they can do next.
export const getDisputeView = async (userId: number, disputeId: number) => {
    const d = await loadDispute(disputeId);
    const req = await loadRequest(d.request.id);
    const me = partyOf(d, req, userId);
    const openedBy = openedByRole(d, req);
    const open = d.status === "OPEN";
    const active = open && !d.escalated_at;
    return {
        ...withEvidence(d),
        request_id: req.id,
        my_role: me,
        opened_by: openedBy,
        deposit: depositSummary(req),
        can_respond: open && me !== openedBy && !d.responded_at,
        can_propose: active,
        can_accept: active && d.proposed_owner_percent !== null && d.proposed_by?.id !== userId,
        can_escalate: active && d.owner_countered && d.borrower_countered,
    };
};

export const getDisputeForRequest = async (userId: number, requestId: number) => {
    const req = await loadRequest(requestId);
    if (!isOwner(req, userId) && !isRequester(req, userId)) throw forbidden("You are not part of this exchange");
    const d = await disputes().findOne({ where: { request: { id: requestId } }, order: { id: "DESC" } });
    if (!d) return null;
    return getDisputeView(userId, d.id);
};

// Admin queue: everything an admin needs to rule (both sides, photos, deposit), oldest open case first.
export const listDisputesForAdmin = async (state: "open" | "resolved") => {
    const rows = await disputes().find({
        where: { status: state === "open" ? "OPEN" : "RESOLVED" },
        relations: ["request", "raised_by", "proposed_by", "escalated_by"],
        order: { created_at: state === "open" ? "ASC" : "DESC" },
        withDeleted: true,
    });
    const out = [];
    for (const d of rows) {
        const req = await loadRequest(d.request.id);
        const pending = !d.escalated_at && !!d.response_due_at && !d.responded_at && d.response_due_at.getTime() > Date.now();
        out.push({
            ...withEvidence(d),
            raised_by: { id: d.raised_by.id, name: d.raised_by.name, role: openedByRole(d, req) },
            request: { id: req.id, status: req.status, due_date: req.due_date, returned_at: req.returned_at },
            item_returned: req.returned_at !== null,
            resource: { id: req.resource.id, title: req.resource.title },
            owner: { id: req.resource.owner.id, name: req.resource.owner.name },
            borrower: { id: req.requester.id, name: req.requester.name },
            deposit: depositSummary(req),
            awaiting_response: pending,
            can_decide: d.status === "OPEN" && !pending,
        });
    }
    return out;
};
