import { Entity, PrimaryGeneratedColumn, Column, ManyToOne, OneToMany, JoinColumn, CreateDateColumn, UpdateDateColumn, Index } from "typeorm";
import { User } from "./User";
import { Resource } from "./Resource";
import { Payment } from "./Payment";

// Legal transitions live in services/requestStateMachine.ts.
export enum RequestStatus {
    PENDING = "PENDING", // Waiting for the owner
    APPROVED = "APPROVED", // Owner approved; item is RESERVED and the exact pickup location is revealed
    REJECTED = "REJECTED", // Owner declined
    CANCELLED = "CANCELLED", // Withdrawn by the requester (or by the owner after approval), or auto-cancelled (no payment / no pickup)
    EXPIRED = "EXPIRED", // Nobody answered a PENDING request in time
    SUPERSEDED = "SUPERSEDED", // Another request for the same item was approved first
    ACTIVE = "ACTIVE", // Picked up, item is with the requester
    OVERDUE = "OVERDUE", // ACTIVE and past due_date
    RETURNED_PENDING_REVIEW = "RETURNED_PENDING_REVIEW", // Requester returned it, owner must confirm
    COMPLETED = "COMPLETED", // Done (donations complete on pickup)
    DISPUTED = "DISPUTED", // Owner claims damage/missing
    RESOLVED_REFUNDED = "RESOLVED_REFUNDED", // Admin ruled for the requester
    RESOLVED_PAID_TO_OWNER = "RESOLVED_PAID_TO_OWNER" // Admin ruled for the owner
}

@Entity("requests")
// Overdue sweep: only live loans are scanned.
@Index("IDX_requests_due_active", ["due_date"], { where: `"status" = 'ACTIVE'` })
// Defence in depth for approval races: an item can be occupied by at most one exchange at a time.
@Index("UQ_requests_one_occupying_per_resource", ["resource"], {
    unique: true,
    where: `"status" IN ('APPROVED','ACTIVE','OVERDUE','RETURNED_PENDING_REVIEW','DISPUTED')`,
})
export class Request {
    @PrimaryGeneratedColumn()
    id: number;

    @ManyToOne(() => Resource)
    resource: Resource;

    @ManyToOne(() => User)
    requester: User;

    // Denormalised from resource.owner at creation, so ownership checks and "my lending" lists need no join.
    @Index()
    @ManyToOne(() => User)
    @JoinColumn({ name: "owner_id" })
    owner: User;

    @Column({
        type: "enum",
        enum: RequestStatus,
        default: RequestStatus.PENDING
    })
    status: RequestStatus;

    // Requested loan window (calendar days). Null for donations.
    @Column({ type: "timestamptz", nullable: true })
    requested_start: Date | null;

    @Column({ type: "timestamptz", nullable: true })
    requested_end: Date | null;

    // Set at pickup: the end of requested_end's day. Drives OVERDUE.
    @Column({ type: "timestamptz", nullable: true })
    due_date: Date | null;

    @Column({ type: "timestamptz", nullable: true })
    approved_at: Date | null;

    @Column({ type: "timestamptz", nullable: true })
    picked_up_at: Date | null;

    @Column({ type: "timestamptz", nullable: true })
    returned_at: Date | null;

    // Snapshot of the listing's deposit (INR) taken when the request is created: the owner sets it on the listing,
    // the borrower cannot change it, and later listing edits do not alter an agreed request. null = no deposit.
    @Column("decimal", { precision: 10, scale: 2, nullable: true })
    security_deposit_amount: number | null;

    // True once the deposit has been received (the outcome lives on the payment row: held / refunded / split).
    @Column({ default: false })
    deposit_paid: boolean;

    // Why the system ended this request (auto-expiry, no payment, no pickup...). null for manual actions.
    @Column({ type: "varchar", length: 200, nullable: true })
    status_reason: string | null;

    @OneToMany(() => Payment, (p) => p.request)
    payments: Payment[];

    @CreateDateColumn()
    created_at: Date;

    @UpdateDateColumn()
    updated_at: Date;
}
