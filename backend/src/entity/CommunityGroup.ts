import { Entity, PrimaryGeneratedColumn, Column, ManyToOne, JoinColumn, CreateDateColumn, Index } from "typeorm";
import { User } from "./User";

// Open community groups (P6-04): anyone verified can create one, any signed-in user can join.
@Entity("community_groups")
export class CommunityGroup {
    @PrimaryGeneratedColumn()
    id: number;

    @Column({ type: "varchar", length: 80 })
    name: string;

    // Lower-cased name, unique, so "Maple St" and "maple st" cannot both exist.
    @Index("UQ_community_groups_name_key", { unique: true })
    @Column({ type: "varchar", length: 80 })
    name_key: string;

    @Column({ type: "varchar", length: 500, default: "" })
    description: string;

    @ManyToOne(() => User)
    @JoinColumn({ name: "created_by" })
    created_by: User;

    @CreateDateColumn({ type: "timestamptz" })
    created_at: Date;
}

export enum GroupRole {
    OWNER = "owner",
    MEMBER = "member",
}

@Entity("group_members")
@Index("UQ_group_members", ["group", "user"], { unique: true })
@Index("IDX_group_members_user", ["user"])
export class GroupMember {
    @PrimaryGeneratedColumn()
    id: number;

    @ManyToOne(() => CommunityGroup, { onDelete: "CASCADE" })
    @JoinColumn({ name: "group_id" })
    group: CommunityGroup;

    @ManyToOne(() => User, { onDelete: "CASCADE" })
    @JoinColumn({ name: "user_id" })
    user: User;

    @Column({ type: "enum", enum: GroupRole, default: GroupRole.MEMBER })
    role: GroupRole;

    @CreateDateColumn({ type: "timestamptz" })
    joined_at: Date;
}

@Entity("group_announcements")
@Index("IDX_group_announcements_group_created", ["group", "created_at"])
export class GroupAnnouncement {
    @PrimaryGeneratedColumn()
    id: number;

    @ManyToOne(() => CommunityGroup, { onDelete: "CASCADE" })
    @JoinColumn({ name: "group_id" })
    group: CommunityGroup;

    @ManyToOne(() => User)
    @JoinColumn({ name: "author_id" })
    author: User;

    @Column({ type: "varchar", length: 150 })
    title: string;

    @Column({ type: "text" })
    body: string;

    @CreateDateColumn({ type: "timestamptz" })
    created_at: Date;
}
