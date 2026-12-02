import { Entity, PrimaryGeneratedColumn, Column, ManyToOne, JoinColumn, CreateDateColumn, Index } from "typeorm";
import { User } from "./User";

export enum ReportTargetType {
    USER = "user",
    RESOURCE = "resource",
}

export enum ReportReason {
    SPAM = "spam",
    INAPPROPRIATE = "inappropriate",
    UNSAFE = "unsafe",
    SCAM = "scam",
    HARASSMENT = "harassment",
    OTHER = "other",
}

export enum ReportStatus {
    OPEN = "OPEN",
    RESOLVED = "RESOLVED", // an admin acted (or confirmed the problem)
    DISMISSED = "DISMISSED", // no action needed
}

// A user or listing reported by a member (P7-03). Target ids have no FK so a hard-deleted target never blocks.
@Entity("reports")
// One open report per reporter and target: stops report spam.
@Index("UQ_reports_open_per_reporter_target", ["reporter", "target_type", "target_id"], {
    unique: true,
    where: `"status" = 'OPEN'`,
})
// The moderation queue: open reports, oldest first.
@Index("IDX_reports_queue", ["status", "created_at"])
export class Report {
    @PrimaryGeneratedColumn()
    id: number;

    @ManyToOne(() => User, { onDelete: "CASCADE" })
    @JoinColumn({ name: "reporter_id" })
    reporter: User;

    @Column({ type: "enum", enum: ReportTargetType })
    target_type: ReportTargetType;

    @Column({ type: "int" })
    target_id: number;

    // The user responsible for the target (the user itself, or the listing's owner).
    @Column({ type: "int" })
    target_user_id: number;

    @Column({ type: "enum", enum: ReportReason })
    reason: ReportReason;

    @Column({ type: "varchar", length: 1000, default: "" })
    details: string;

    @Column({ type: "enum", enum: ReportStatus, default: ReportStatus.OPEN })
    status: ReportStatus;

    @ManyToOne(() => User, { nullable: true })
    @JoinColumn({ name: "resolved_by" })
    resolved_by: User | null;

    @Column({ type: "text", nullable: true })
    resolution_note: string | null;

    // What the admin did: none | hide_resource | remove_resource | suspend_user
    @Column({ type: "varchar", length: 30, nullable: true })
    action_taken: string | null;

    @Column({ type: "timestamptz", nullable: true })
    resolved_at: Date | null;

    @CreateDateColumn({ type: "timestamptz" })
    created_at: Date;
}
