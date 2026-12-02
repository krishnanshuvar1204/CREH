import { AppDataSource } from "../data-source";
import { NotificationType } from "../entity/Notification";
import { Report, ReportReason, ReportStatus, ReportTargetType } from "../entity/Report";
import { Resource } from "../entity/Resource";
import { User } from "../entity/User";
import { badRequest, conflict, notFound } from "../lib/errors";
import { audit, hideResource, removeResource, suspendUser } from "./adminService";
import { notify } from "./notificationService";

const reports = () => AppDataSource.getRepository(Report);

// Any verified member can report a user or a listing (FR-G-3).
export const createReport = async (
    reporterId: number,
    input: { target_type: ReportTargetType; target_id: number; reason: ReportReason; details?: string }
) => {
    let targetUserId: number;
    if (input.target_type === ReportTargetType.USER) {
        const u = await AppDataSource.getRepository(User).findOneBy({ id: input.target_id });
        if (!u || u.deleted_at) throw notFound("User not found");
        targetUserId = u.id;
    } else {
        const r = await AppDataSource.getRepository(Resource).findOne({ where: { id: input.target_id }, relations: ["owner"] });
        if (!r || r.hidden_at) throw notFound("Resource not found");
        targetUserId = r.owner.id;
    }
    if (targetUserId === reporterId) throw badRequest("You cannot report yourself or your own item");

    try {
        const saved = await reports().save(
            reports().create({
                reporter: { id: reporterId },
                target_type: input.target_type,
                target_id: input.target_id,
                target_user_id: targetUserId,
                reason: input.reason,
                details: input.details ?? "",
            })
        );
        return { id: saved.id, status: saved.status, created_at: saved.created_at };
    } catch (err) {
        if ((err as { code?: string }).code === "23505") throw conflict("You already have an open report for this");
        throw err;
    }
};

// ---- Moderation queue (P7-03) ----
export const listReports = async (opts: { status: ReportStatus | "all"; type?: ReportTargetType; limit: number; offset: number }) => {
    const qb = reports()
        .createQueryBuilder("r")
        .leftJoin("r.reporter", "rep")
        .addSelect(["rep.id", "rep.name"])
        .orderBy("r.created_at", opts.status === ReportStatus.OPEN ? "ASC" : "DESC") // queue: oldest first
        .addOrderBy("r.id", "ASC")
        .take(opts.limit)
        .skip(opts.offset);
    if (opts.status !== "all") qb.andWhere("r.status = :s", { s: opts.status });
    if (opts.type) qb.andWhere("r.target_type = :t", { t: opts.type });
    const [rows, total] = await qb.getManyAndCount();

    // Resolve target labels in two batched queries (users + resources) instead of per row.
    const userIds = [...new Set(rows.map((r) => r.target_user_id))];
    const resIds = rows.filter((r) => r.target_type === ReportTargetType.RESOURCE).map((r) => r.target_id);
    const userRows = userIds.length
        ? await AppDataSource.query(`SELECT id, name, suspended_at FROM users WHERE id = ANY($1)`, [userIds])
        : [];
    const resRows = resIds.length
        ? await AppDataSource.query(`SELECT id, title, hidden_at, deleted_at FROM resources WHERE id = ANY($1)`, [resIds])
        : [];
    const uMap = new Map<number, any>(userRows.map((u: any) => [u.id, u]));
    const rMap = new Map<number, any>(resRows.map((r: any) => [r.id, r]));

    return {
        total,
        items: rows.map((r) => {
            const u = uMap.get(r.target_user_id);
            const res = r.target_type === ReportTargetType.RESOURCE ? rMap.get(r.target_id) : null;
            return {
                id: r.id,
                target_type: r.target_type,
                target_id: r.target_id,
                reason: r.reason,
                details: r.details,
                status: r.status,
                action_taken: r.action_taken,
                resolution_note: r.resolution_note,
                created_at: r.created_at,
                resolved_at: r.resolved_at,
                reporter: { id: r.reporter.id, name: r.reporter.name },
                target_user: u ? { id: u.id, name: u.name, suspended: !!u.suspended_at } : null,
                target_resource: res ? { id: res.id, title: res.title, hidden: !!res.hidden_at, deleted: !!res.deleted_at } : null,
            };
        }),
    };
};

export type ReportAction = "none" | "hide_resource" | "remove_resource" | "suspend_user";

export const resolveReport = async (
    adminId: number,
    reportId: number,
    input: { outcome: "resolved" | "dismissed"; action: ReportAction; note: string }
) => {
    const rep = await reports().findOne({ where: { id: reportId }, relations: ["reporter"] });
    if (!rep) throw notFound("Report not found");
    if (rep.status !== ReportStatus.OPEN) throw conflict("This report is already closed");
    if (input.outcome === "dismissed" && input.action !== "none") throw badRequest("A dismissed report cannot trigger an action");
    if ((input.action === "hide_resource" || input.action === "remove_resource") && rep.target_type !== ReportTargetType.RESOURCE) {
        throw badRequest("That action only applies to reported listings");
    }

    // Claim the report first so two admins cannot both act on it.
    const claimed = await reports()
        .createQueryBuilder()
        .update()
        .set({
            status: input.outcome === "dismissed" ? ReportStatus.DISMISSED : ReportStatus.RESOLVED,
            resolved_by: { id: adminId },
            resolution_note: input.note,
            action_taken: input.action,
            resolved_at: () => "now()",
        })
        .where("id = :id AND status = 'OPEN'", { id: reportId })
        .execute();
    if (!claimed.affected) throw conflict("This report is already closed");

    try {
        if (input.action === "hide_resource") await hideResource(adminId, rep.target_id, input.note);
        else if (input.action === "remove_resource") await removeResource(adminId, rep.target_id, input.note);
        else if (input.action === "suspend_user") await suspendUser(adminId, rep.target_user_id, input.note);
    } catch (err) {
        // The action was refused (e.g. exchange in progress): reopen the report so nothing is lost.
        await reports().update(
            { id: reportId },
            { status: ReportStatus.OPEN, resolved_by: null, resolution_note: null, action_taken: null, resolved_at: null }
        );
        throw err;
    }
    await audit(adminId, `report.${input.outcome}`, "report", reportId, `${input.action}: ${input.note}`);
    await notify({
        userId: rep.reporter.id,
        type: NotificationType.MODERATION_NOTICE,
        title: "Your report was reviewed",
        body:
            input.outcome === "dismissed"
                ? "Thanks for your report. We reviewed it and no action was needed."
                : "Thanks for your report. We reviewed it and took action.",
        dedupeKey: `report_resolved:${reportId}`,
    });
    return { id: reportId, status: input.outcome === "dismissed" ? ReportStatus.DISMISSED : ReportStatus.RESOLVED, action_taken: input.action };
};
