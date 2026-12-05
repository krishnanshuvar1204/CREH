import { Entity, PrimaryGeneratedColumn, Column, ManyToOne, CreateDateColumn } from "typeorm";
import { Request } from "./Request";
import { User } from "./User";

export enum DisputeKind {
    NON_RETURN = "NON_RETURN", // owner: the item was never given back
    DAMAGE = "DAMAGE", // owner: it came back damaged or incomplete
    NOT_AS_DESCRIBED = "NOT_AS_DESCRIBED", // borrower: the item is not what the listing promised
    OTHER = "OTHER",
}

export enum DisputeResolution {
    ADMIN = "ADMIN", // an admin decided
    SETTLEMENT = "SETTLEMENT", // both parties agreed on a split
}

// A case between the two parties of an exchange. Either party can open one (see requestStateMachine). The other
// party gets a response window; they can negotiate a split of the deposit; an admin decides when they cannot agree.
@Entity("disputes")
export class Dispute {
    @PrimaryGeneratedColumn()
    id: number;

    @ManyToOne(() => Request)
    request: Request;

    @ManyToOne(() => User)
    raised_by: User;

    @Column({ type: "varchar", length: 20, default: DisputeKind.OTHER })
    kind: DisputeKind;

    @Column("text")
    reason: string;

    // Photos / screenshots from the party that opened the case.
    @Column("text", { array: true, default: () => "'{}'" })
    evidence_urls: string[];

    @Column({ default: "OPEN" })
    status: string; // OPEN, RESOLVED

    // The other party's side of the story. They have until response_due_at; an admin decides after that either way.
    @Column({ type: "timestamptz", nullable: true })
    response_due_at: Date | null;

    @Column({ type: "text", nullable: true })
    response_text: string | null;

    @Column("text", { array: true, default: () => "'{}'" })
    response_evidence_urls: string[];

    @Column({ type: "timestamptz", nullable: true })
    responded_at: Date | null;

    // Settlement negotiation: the percentage of the deposit the OWNER would receive (the rest goes back to the
    // borrower). The other party accepts or counter-proposes; acceptance resolves the case without an admin.
    @Column({ type: "smallint", nullable: true })
    proposed_owner_percent: number | null;

    @ManyToOne(() => User, { nullable: true })
    proposed_by: User | null;

    // Tracks whether each side has countered a split proposal at least once (unlocks manual escalation to an admin).
    @Column({ type: "boolean", default: false })
    owner_countered: boolean;

    @Column({ type: "boolean", default: false })
    borrower_countered: boolean;

    @Column({ type: "timestamptz", nullable: true })
    escalated_at: Date | null;

    @ManyToOne(() => User, { nullable: true })
    escalated_by: User | null;

    // The final decision. 0 = full refund to the borrower, 100 = the owner keeps the whole deposit.
    @Column({ type: "smallint", nullable: true })
    resolved_owner_percent: number | null;

    @Column({ type: "varchar", length: 20, nullable: true })
    resolution: DisputeResolution | null;

    @Column({ type: "timestamptz", nullable: true })
    resolved_at: Date | null;

    @ManyToOne(() => User, { nullable: true })
    resolved_by: User | null;

    @Column("text", { nullable: true })
    admin_notes: string;

    @CreateDateColumn()
    created_at: Date;
}
