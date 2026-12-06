import { Entity, PrimaryGeneratedColumn, Column, ManyToOne, CreateDateColumn, Index } from "typeorm";
import { User } from "./User";
import { Request } from "./Request";

// One review per direction per exchange (P6-01): the same reviewer cannot review the same request twice.
@Entity("reviews")
@Index("UQ_reviews_request_reviewer", ["request", "reviewer"], { unique: true })
@Index("IDX_reviews_reviewee_created", ["reviewee", "created_at"])
export class Review {
    @PrimaryGeneratedColumn()
    id: number;

    @ManyToOne(() => User)
    reviewer: User;

    @ManyToOne(() => User)
    reviewee: User;

    @ManyToOne(() => Request)
    request: Request;

    @Column("int")
    rating: number; // 1 to 5

    @Column("text")
    comment: string;

    // Reviews are blind: hidden (and not counted in reputation) until both sides reviewed, or REVIEW_REVEAL_DAYS passed.
    @Column({ type: "timestamptz", nullable: true })
    revealed_at: Date | null;

    @CreateDateColumn()
    created_at: Date;
}
