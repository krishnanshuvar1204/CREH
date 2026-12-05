import { MigrationInterface, QueryRunner } from "typeorm";

export class DisputeCounterEscalation1796486500000 implements MigrationInterface {
    name = "DisputeCounterEscalation1796486500000";

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "disputes" ADD "owner_countered" boolean NOT NULL DEFAULT false`);
        await queryRunner.query(`ALTER TABLE "disputes" ADD "borrower_countered" boolean NOT NULL DEFAULT false`);
        await queryRunner.query(`ALTER TABLE "disputes" ADD "escalated_at" TIMESTAMP WITH TIME ZONE`);
        await queryRunner.query(`ALTER TABLE "disputes" ADD "escalatedById" integer`);
        await queryRunner.query(
            `ALTER TABLE "disputes" ADD CONSTRAINT "FK_disputes_escalated_by" FOREIGN KEY ("escalatedById") REFERENCES "users"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`
        );
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "disputes" DROP CONSTRAINT "FK_disputes_escalated_by"`);
        await queryRunner.query(`ALTER TABLE "disputes" DROP COLUMN "escalatedById"`);
        await queryRunner.query(`ALTER TABLE "disputes" DROP COLUMN "escalated_at"`);
        await queryRunner.query(`ALTER TABLE "disputes" DROP COLUMN "borrower_countered"`);
        await queryRunner.query(`ALTER TABLE "disputes" DROP COLUMN "owner_countered"`);
    }
}
