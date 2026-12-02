import { Brackets, EntityManager, In } from "typeorm";
import { AppDataSource } from "../data-source";
import { AuditLog } from "../entity/AuditLog";
import { NotificationType } from "../entity/Notification";
import { Request, RequestStatus } from "../entity/Request";
import { Resource } from "../entity/Resource";
import { User, UserRole, VerificationStatus } from "../entity/User";
import { badRequest, conflict, forbidden, notFound } from "../lib/errors";
import { enqueueReputation } from "../queue/queues";
import { notify } from "./notificationService";
import { OPEN_EXCHANGE } from "./resourceService";
import { revokeAllForUser } from "./tokenService";
import { invalidateDiscovery } from "./discoveryCache";

const users = () => AppDataSource.getRepository(User);
const resources = () => AppDataSource.getRepository(Resource);

// ---- Audit trail ----
export const audit = (
    adminId: number,
    action: string,
    targetType: string,
    targetId: number,
    note?: string | null,
    em?: EntityManager
) => {
    const repo = (em ?? AppDataSource.manager).getRepository(AuditLog);
    return repo.save(repo.create({ admin: { id: adminId }, action, target_type: targetType, target_id: targetId, note: note ?? null }));
};

export const listAudit = async (limit: number, offset: number) => {
    const [rows, total] = await AppDataSource.getRepository(AuditLog).findAndCount({
        relations: ["admin"],
        order: { created_at: "DESC", id: "DESC" },
        take: limit,
        skip: offset,
    });
    return {
        total,
        items: rows.map((a) => ({
            id: a.id,
            action: a.action,
            target_type: a.target_type,
            target_id: a.target_id,
            note: a.note,
            created_at: a.created_at,
            admin: { id: a.admin.id, name: a.admin.name },
        })),
    };
};

// ---- Users (P7-01) ----
export type UserFilter = "all" | "suspended" | VerificationStatus;

const adminUserView = (u: User) => ({
    id: u.id,
    name: u.name,
    email: u.email,
    role: u.role,
    verification_status: u.verification_status,
    reputation_score: u.reputation_score,
    suspended_at: u.suspended_at,
    community_verification_note: u.community_verification_note,
    community_verification_submitted_at: u.community_verification_submitted_at,
    created_at: u.created_at,
});

export const listUsers = async (opts: { q?: string; status: UserFilter; limit: number; offset: number }) => {
    const qb = users()
        .createQueryBuilder("u")
        .where("u.deleted_at IS NULL")
        .orderBy("u.created_at", "DESC")
        .addOrderBy("u.id", "DESC")
        .take(opts.limit)
        .skip(opts.offset);
    if (opts.q) {
        const like = `%${opts.q.replace(/[%_\\]/g, "\\$&")}%`;
        qb.andWhere(new Brackets((w) => w.where("u.name ILIKE :like").orWhere("u.email ILIKE :like"))).setParameter("like", like);
    }
    if (opts.status === "suspended") qb.andWhere("u.suspended_at IS NOT NULL");
    else if (opts.status !== "all") qb.andWhere("u.verification_status = :vs", { vs: opts.status });
    const [rows, total] = await qb.getManyAndCount();
    return { total, items: rows.map(adminUserView) };
};

const loadTargetUser = async (id: number) => {
    const u = await users().findOneBy({ id });
    if (!u || u.deleted_at) throw notFound("User not found");
    return u;
};

export const getUser = async (id: number) => {
    const u = await loadTargetUser(id);
    const [stats]: { listings: string; borrowed: string; lent: string; open_reports: string }[] = await AppDataSource.query(
        `SELECT
            (SELECT COUNT(*) FROM resources WHERE "ownerId" = $1 AND deleted_at IS NULL) AS listings,
            (SELECT COUNT(*) FROM requests WHERE "requesterId" = $1) AS borrowed,
            (SELECT COUNT(*) FROM requests WHERE owner_id = $1) AS lent,
            (SELECT COUNT(*) FROM reports WHERE target_user_id = $1 AND status = 'OPEN') AS open_reports`,
        [id]
    );
    return {
        ...adminUserView(u),
        listings: Number(stats.listings),
        requests_made: Number(stats.borrowed),
        requests_received: Number(stats.lent),
        open_reports: Number(stats.open_reports),
    };
};

export const suspendUser = async (adminId: number, userId: number, reason: string) => {
    if (adminId === userId) throw badRequest("You cannot suspend yourself");
    const u = await loadTargetUser(userId);
    if (u.role === UserRole.ADMIN) throw forbidden("Admin accounts cannot be suspended");
    if (u.suspended_at) throw conflict("This account is already suspended");
    await users().update({ id: userId }, { suspended_at: new Date() });
    await revokeAllForUser(userId); // kills every session; requireAuth also rejects suspended users on each call
    await invalidateDiscovery("user.suspend"); // their listings leave discovery
    await audit(adminId, "user.suspend", "user", userId, reason);
    return getUser(userId);
};

export const unsuspendUser = async (adminId: number, userId: number, note?: string) => {
    const u = await loadTargetUser(userId);
    if (!u.suspended_at) throw conflict("This account is not suspended");
    await users().update({ id: userId }, { suspended_at: null });
    await invalidateDiscovery("user.unsuspend");
    await audit(adminId, "user.unsuspend", "user", userId, note);
    return getUser(userId);
};

// Community verification decision (FR-A-5): approve from email_verified/community_pending, reject only pending requests.
export const decideVerification = async (adminId: number, userId: number, decision: "approve" | "reject", note?: string) => {
    const u = await loadTargetUser(userId);
    if (decision === "approve") {
        if (u.verification_status === VerificationStatus.UNVERIFIED) throw conflict("The user has not verified their email yet");
        if (u.verification_status === VerificationStatus.COMMUNITY_VERIFIED) throw conflict("Already community verified");
        await users().update({ id: userId }, { verification_status: VerificationStatus.COMMUNITY_VERIFIED });
    } else {
        if (u.verification_status !== VerificationStatus.COMMUNITY_PENDING) throw conflict("There is no pending verification request to reject");
        await users().update({ id: userId }, { verification_status: VerificationStatus.EMAIL_VERIFIED });
    }
    await audit(adminId, `user.verification_${decision}`, "user", userId, note);
    await invalidateDiscovery("user.verification"); // owner badge shown in results
    await notify({
        userId,
        type: NotificationType.MODERATION_NOTICE,
        title: decision === "approve" ? "You are now a verified neighbour" : "Verification request declined",
        body:
            decision === "approve"
                ? "Your community verification was approved. A verified badge now shows on your profile."
                : `Your community verification request was declined.${note ? ` Note from the team: ${note}` : ""}`,
        email: true,
    });
    if (decision === "approve") await enqueueReputation(userId); // verification feeds the reputation bonus
    return getUser(userId);
};

// ---- Resources (P7-02) ----
export const listResources = async (opts: { q?: string; state: "all" | "hidden" | "deleted"; limit: number; offset: number }) => {
    const qb = resources()
        .createQueryBuilder("r")
        .withDeleted()
        .leftJoin("r.owner", "o")
        .addSelect(["o.id", "o.name"])
        .orderBy("r.created_at", "DESC")
        .addOrderBy("r.id", "DESC")
        .take(opts.limit)
        .skip(opts.offset);
    if (opts.state === "hidden") qb.where("r.hidden_at IS NOT NULL AND r.deleted_at IS NULL");
    else if (opts.state === "deleted") qb.where("r.deleted_at IS NOT NULL");
    else qb.where("r.deleted_at IS NULL");
    if (opts.q) qb.andWhere("r.title ILIKE :like", { like: `%${opts.q.replace(/[%_\\]/g, "\\$&")}%` });
    const [rows, total] = await qb.getManyAndCount();
    return {
        total,
        items: rows.map((r) => ({
            id: r.id,
            title: r.title,
            category: r.category,
            resource_type: r.resource_type,
            availability: r.availability,
            hidden_at: r.hidden_at,
            hidden_reason: r.hidden_reason,
            deleted_at: r.deleted_at,
            created_at: r.created_at,
            owner: { id: r.owner.id, name: r.owner.name },
        })),
    };
};

const loadTargetResource = async (id: number) => {
    const r = await resources().findOne({ where: { id }, relations: ["owner"] });
    if (!r) throw notFound("Resource not found");
    return r;
};

const notifyOwner = (r: Resource, title: string, body: string) =>
    notify({ userId: r.owner.id, type: NotificationType.MODERATION_NOTICE, title, body });

// Pending requests cannot be approved for a hidden/removed item: decline them. In-flight exchanges continue.
const rejectPending = (em: EntityManager, resourceId: number) =>
    em.update(Request, { resource: { id: resourceId }, status: RequestStatus.PENDING }, { status: RequestStatus.REJECTED });

export const hideResource = async (adminId: number, id: number, reason: string) => {
    const r = await loadTargetResource(id);
    if (r.hidden_at) throw conflict("This item is already hidden");
    await AppDataSource.transaction(async (em) => {
        await em.update(Resource, { id }, { hidden_at: new Date(), hidden_reason: reason });
        await rejectPending(em, id);
        await audit(adminId, "resource.hide", "resource", id, reason, em);
    });
    await invalidateDiscovery("resource.hide");
    await notifyOwner(r, `Your listing was hidden: ${r.title}`, `A moderator hid "${r.title}". Reason: ${reason}`);
    return { id, hidden: true };
};

export const unhideResource = async (adminId: number, id: number, note?: string) => {
    const r = await loadTargetResource(id);
    if (!r.hidden_at) throw conflict("This item is not hidden");
    await resources().update({ id }, { hidden_at: null, hidden_reason: null });
    await audit(adminId, "resource.unhide", "resource", id, note);
    await invalidateDiscovery("resource.unhide");
    await notifyOwner(r, `Your listing is visible again: ${r.title}`, `A moderator restored "${r.title}".`);
    return { id, hidden: false };
};

// Soft delete (history kept). Refused while an exchange is in flight: hide the item instead.
export const removeResource = async (adminId: number, id: number, reason: string) => {
    const r = await loadTargetResource(id);
    const open = await AppDataSource.getRepository(Request).count({ where: { resource: { id }, status: In(OPEN_EXCHANGE) } });
    if (open > 0) throw conflict("This item has an exchange in progress. Hide it now and remove it once the exchange ends.");
    await AppDataSource.transaction(async (em) => {
        await rejectPending(em, id);
        await em.softDelete(Resource, { id });
        await audit(adminId, "resource.remove", "resource", id, reason, em);
    });
    await invalidateDiscovery("resource.remove");
    await notifyOwner(r, `Your listing was removed: ${r.title}`, `A moderator removed "${r.title}". Reason: ${reason}`);
    return { id, removed: true };
};
