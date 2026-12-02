import { AppDataSource } from "../data-source";
import { CommunityGroup, GroupAnnouncement, GroupMember, GroupRole } from "../entity/CommunityGroup";
import { NotificationType } from "../entity/Notification";
import { User } from "../entity/User";
import { conflict, forbidden, notFound } from "../lib/errors";
import { notifyMany } from "./notificationService";

const groups = () => AppDataSource.getRepository(CommunityGroup);
const members = () => AppDataSource.getRepository(GroupMember);
const announcements = () => AppDataSource.getRepository(GroupAnnouncement);

const toGroup = (g: CommunityGroup, extra: { member_count: number; role: GroupRole | null }) => ({
    id: g.id,
    name: g.name,
    description: g.description,
    created_at: g.created_at,
    member_count: extra.member_count,
    is_member: extra.role !== null,
    my_role: extra.role,
});

const myRole = async (groupId: number, userId?: number): Promise<GroupRole | null> => {
    if (!userId) return null;
    const m = await members().findOneBy({ group: { id: groupId }, user: { id: userId } });
    return m?.role ?? null;
};

const loadGroup = async (id: number) => {
    const g = await groups().findOneBy({ id });
    if (!g) throw notFound("Group not found");
    return g;
};

export const listGroups = async (userId: number | undefined, opts: { q?: string; mine?: boolean; limit: number; offset: number }) => {
    const qb = AppDataSource.createQueryBuilder()
        .select(["g.id AS id", "g.name AS name", "g.description AS description", "g.created_at AS created_at"])
        .addSelect("(SELECT COUNT(*) FROM group_members gm WHERE gm.group_id = g.id)", "member_count")
        .addSelect("(SELECT gm.role FROM group_members gm WHERE gm.group_id = g.id AND gm.user_id = :uid)", "my_role")
        .from(CommunityGroup, "g")
        .setParameter("uid", userId ?? 0)
        .orderBy("member_count", "DESC")
        .addOrderBy("g.id", "DESC")
        .limit(opts.limit)
        .offset(opts.offset);
    if (opts.q) qb.andWhere("g.name_key LIKE :q", { q: `%${opts.q.toLowerCase().replace(/[%_]/g, "")}%` });
    if (opts.mine && userId) {
        qb.andWhere("EXISTS (SELECT 1 FROM group_members m WHERE m.group_id = g.id AND m.user_id = :uid)");
    }
    const rows = await qb.getRawMany();
    return rows.map((r) =>
        toGroup(r as CommunityGroup, { member_count: Number(r.member_count), role: (r.my_role as GroupRole) ?? null })
    );
};

export const getGroup = async (groupId: number, userId?: number) => {
    const g = await loadGroup(groupId);
    const member_count = await members().countBy({ group: { id: g.id } });
    return toGroup(g, { member_count, role: await myRole(g.id, userId) });
};

export const createGroup = async (userId: number, input: { name: string; description?: string }) => {
    const name_key = input.name.toLowerCase();
    if (await groups().existsBy({ name_key })) throw conflict("A group with that name already exists");
    const id = await AppDataSource.transaction(async (em) => {
        let g: CommunityGroup;
        try {
            g = await em.save(
                em.create(CommunityGroup, {
                    name: input.name,
                    name_key,
                    description: input.description ?? "",
                    created_by: { id: userId } as User,
                })
            );
        } catch (err) {
            if ((err as { code?: string }).code === "23505") throw conflict("A group with that name already exists");
            throw err;
        }
        await em.save(em.create(GroupMember, { group: { id: g.id }, user: { id: userId }, role: GroupRole.OWNER }));
        return g.id;
    });
    return getGroup(id, userId);
};

export const joinGroup = async (userId: number, groupId: number) => {
    const g = await loadGroup(groupId);
    await members()
        .createQueryBuilder()
        .insert()
        .values({ group: { id: g.id }, user: { id: userId }, role: GroupRole.MEMBER })
        .orIgnore() // joining twice is a no-op
        .execute();
    return getGroup(g.id, userId);
};

export const leaveGroup = async (userId: number, groupId: number) => {
    const g = await loadGroup(groupId);
    const role = await myRole(g.id, userId);
    if (!role) throw conflict("You are not a member of this group");
    if (role === GroupRole.OWNER) throw conflict("The group owner cannot leave the group.");
    await members().delete({ group: { id: g.id }, user: { id: userId } });
    return getGroup(g.id, userId);
};

// Members only: announcements are the group's private feed.
export const listAnnouncements = async (userId: number, groupId: number, limit: number, offset: number) => {
    const g = await loadGroup(groupId);
    if (!(await myRole(g.id, userId))) throw forbidden("Join the group to see its announcements");
    const [rows, total] = await announcements().findAndCount({
        where: { group: { id: g.id } },
        relations: ["author"],
        order: { created_at: "DESC" },
        take: limit,
        skip: offset,
    });
    return {
        total,
        items: rows.map((a) => ({
            id: a.id,
            title: a.title,
            body: a.body,
            created_at: a.created_at,
            author: { id: a.author.id, name: a.author.name },
        })),
    };
};

// Only the group owner posts. Every other member gets an in-app notification (+ email via the queue).
export const postAnnouncement = async (userId: number, groupId: number, input: { title: string; body: string }) => {
    const g = await loadGroup(groupId);
    if ((await myRole(g.id, userId)) !== GroupRole.OWNER) throw forbidden("Only the group owner can post announcements");
    const a = await announcements().save(
        announcements().create({ group: { id: g.id }, author: { id: userId }, title: input.title, body: input.body })
    );
    const recipients = await members().find({ where: { group: { id: g.id } }, relations: ["user"] });
    const author = recipients.find((m) => m.user.id === userId)?.user.name ?? "The group owner";
    await notifyMany(
        recipients
            .filter((m) => m.user.id !== userId)
            .map((m) => ({
                userId: m.user.id,
                type: NotificationType.GROUP_ANNOUNCEMENT,
                title: `${g.name}: ${input.title}`,
                body: input.body.length > 300 ? `${input.body.slice(0, 297)}...` : input.body,
                dedupeKey: `group_announcement:${a.id}`,
            }))
    );
    return { id: a.id, title: a.title, body: a.body, created_at: a.created_at, author: { id: userId, name: author } };
};

