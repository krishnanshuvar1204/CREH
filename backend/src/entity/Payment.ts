import { Entity, PrimaryGeneratedColumn, Column, ManyToOne, JoinColumn, CreateDateColumn, UpdateDateColumn, Index } from "typeorm";
import { Request } from "./Request";

export enum PaymentStatus {
    CREATED = "CREATED", // Razorpay order exists, money not received yet
    CAPTURED = "CAPTURED", // money received and held for the exchange
    SETTLED = "SETTLED", // an outcome was decided: refund_target_paise goes back, owner_share_paise is owed to the owner
    RETURNED = "RETURNED", // money arrived that could not be held (request already cancelled, duplicate payment): refunded in full
    FAILED = "FAILED", // abandoned / never completed
}

// One row per Razorpay order for a request's security deposit. Razorpay (webhooks + verify) is the source of
// truth for "was it paid"; this table is the source of truth for "who gets what".
@Entity("payments")
// An exchange can hold at most one deposit at a time (a second capture is refunded straight away).
@Index("UQ_payments_one_held_per_request", ["request"], { unique: true, where: `"status" IN ('CAPTURED','SETTLED')` })
@Index("IDX_payments_request", ["request"])
// Payout queue for the admin: owner shares not yet paid out.
@Index("IDX_payments_owner_due", ["owner_share_paise"], { where: `"owner_share_paise" > 0 AND "owner_paid_out_at" IS NULL` })
export class Payment {
    @PrimaryGeneratedColumn()
    id: number;

    @ManyToOne(() => Request, (r) => r.payments, { onDelete: "RESTRICT" })
    @JoinColumn({ name: "request_id" })
    request: Request;

    @Column({ type: "varchar", length: 64, unique: true })
    razorpay_order_id: string;

    @Column({ type: "varchar", length: 64, nullable: true, unique: true })
    razorpay_payment_id: string | null;

    @Column({ type: "int" })
    amount_paise: number;

    @Column({ type: "varchar", length: 3, default: "INR" })
    currency: string;

    @Column({ type: "enum", enum: PaymentStatus, default: PaymentStatus.CREATED })
    status: PaymentStatus;

    // The decision, fixed at settlement: how much goes back to the borrower and how much the owner is owed.
    // refund_target_paise + owner_share_paise = amount_paise.
    @Column({ type: "int", default: 0 })
    refund_target_paise: number;

    @Column({ type: "int", default: 0 })
    owner_share_paise: number;

    // Last known amount Razorpay has refunded for this payment. The sweep retries until it reaches the target.
    @Column({ type: "int", default: 0 })
    refunded_paise: number;

    @Column({ type: "text", nullable: true })
    refund_error: string | null;

    // The owner's share is paid out manually by an admin for now (no Razorpay Route).
    @Column({ type: "timestamptz", nullable: true })
    owner_paid_out_at: Date | null;

    @Column({ type: "text", nullable: true })
    owner_payout_note: string | null;

    @Column({ type: "timestamptz", nullable: true })
    captured_at: Date | null;

    @Column({ type: "timestamptz", nullable: true })
    settled_at: Date | null;

    @CreateDateColumn({ type: "timestamptz" })
    created_at: Date;

    @UpdateDateColumn({ type: "timestamptz" })
    updated_at: Date;
}
