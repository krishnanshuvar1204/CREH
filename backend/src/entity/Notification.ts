import { Entity, PrimaryGeneratedColumn, Column, ManyToOne, JoinColumn, CreateDateColumn, Index } from "typeorm";
import { User } from "./User";

export enum NotificationType {
    REQUEST_NEW = "request_new", // owner: someone asked for your item
    REQUEST_APPROVED = "request_approved", // requester
    REQUEST_REJECTED = "request_rejected", // requester
    REQUEST_CANCELLED = "request_cancelled", // the other party
    REQUEST_SUPERSEDED = "request_superseded", // requester: item went to someone else
    DEPOSIT_PAID = "deposit_paid", // owner
    PICKUP_CONFIRMED = "pickup_confirmed", // requester (loan started, or donation handed over)
    RETURN_SUBMITTED = "return_submitted", // owner: please confirm the return
    RETURN_CONFIRMED = "return_confirmed", // requester: exchange completed
    DISPUTE_OPENED = "dispute_opened", // requester
    DISPUTE_RESOLVED = "dispute_resolved", // both parties
    DUE_SOON = "due_soon", // borrower: due within 24 h
    OVERDUE = "overdue", // borrower + owner: loan flagged overdue
    OVERDUE_REMINDER = "overdue_reminder", // borrower: daily nudge; owner too from day 3 (escalation)
    REVIEW_RECEIVED = "review_received", // reviewee: someone reviewed you
    GROUP_ANNOUNCEMENT = "group_announcement", // every member of a group except the author
    MODERATION_NOTICE = "moderation_notice", // an admin acted on your account / listing / report
    DEPOSIT_REFUNDED = "deposit_refunded", // borrower: (part of) the deposit is on its way back
    REQUEST_EXPIRED = "request_expired", // requester: nobody answered in time
    SETTLEMENT_PROPOSED = "settlement_proposed", // the other party of a dispute proposed a split
    PICKUP_REMINDER = "pickup_reminder", // owner + borrower: an approved, paid request is about to be auto-cancelled
    PAYMENT_REMINDER = "payment_reminder", // borrower: the deposit must be paid soon or the approval is cancelled
    NO_SHOW_REPORTED = "no_show_reported", // borrower: the owner reported that you did not collect the item
    HANDOVER_CLAIMED = "handover_claimed", // owner: the borrower says they received the item; confirm or object
    HANDOVER_DISPUTED = "handover_disputed", // borrower: the owner says the handover has not happened
}

export enum EmailStatus {
    PENDING = "pending", // waiting to be (re)sent by the queue
    SENT = "sent",
    FAILED = "failed", // retries exhausted
    SKIPPED = "skipped", // no email for this notification
}

@Entity("notifications")
// The bell: a user's newest / unread notifications.
@Index("IDX_notifications_user_created", ["user", "created_at"])
@Index("IDX_notifications_user_unread", ["user"], { where: `"read_at" IS NULL` })
// Email outbox sweep: only rows still waiting are scanned.
@Index("IDX_notifications_email_pending", ["created_at"], { where: `"email_status" = 'pending'` })
// Makes reminders idempotent: the same event for the same user can only be recorded once.
@Index("UQ_notifications_dedupe", ["user", "dedupe_key"], { unique: true, where: `"dedupe_key" IS NOT NULL` })
export class Notification {
    @PrimaryGeneratedColumn()
    id: number;

    @ManyToOne(() => User, { onDelete: "CASCADE" })
    @JoinColumn({ name: "user_id" })
    user: User;

    @Column({ type: "enum", enum: NotificationType })
    type: NotificationType;

    @Column({ type: "varchar", length: 200 })
    title: string;

    @Column({ type: "text" })
    body: string;

    // The exchange this is about (no FK: notifications outlive nothing, but must never block a request delete).
    @Column({ type: "int", nullable: true })
    request_id: number | null;

    @Column({ type: "varchar", length: 120, nullable: true })
    dedupe_key: string | null;

    @Column({ type: "timestamptz", nullable: true })
    read_at: Date | null;

    @Column({ type: "enum", enum: EmailStatus, default: EmailStatus.PENDING })
    email_status: EmailStatus;

    @Column({ type: "int", default: 0 })
    email_attempts: number;

    @Column({ type: "text", nullable: true })
    email_error: string | null;

    @Column({ type: "timestamptz", nullable: true })
    email_sent_at: Date | null;

    @CreateDateColumn({ type: "timestamptz" })
    created_at: Date;
}
