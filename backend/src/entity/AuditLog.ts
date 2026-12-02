import { Entity, PrimaryGeneratedColumn, Column, ManyToOne, JoinColumn, CreateDateColumn, Index } from "typeorm";
import { User } from "./User";

// Who did what to whom: every admin action writes one row (P7).
@Entity("audit_logs")
@Index("IDX_audit_logs_created", ["created_at"])
export class AuditLog {
    @PrimaryGeneratedColumn()
    id: number;

    @ManyToOne(() => User)
    @JoinColumn({ name: "admin_id" })
    admin: User;

    @Column({ type: "varchar", length: 50 })
    action: string; // e.g. user.suspend, resource.hide, report.resolve

    @Column({ type: "varchar", length: 20 })
    target_type: string;

    @Column({ type: "int" })
    target_id: number;

    @Column({ type: "text", nullable: true })
    note: string | null;

    @CreateDateColumn({ type: "timestamptz" })
    created_at: Date;
}
