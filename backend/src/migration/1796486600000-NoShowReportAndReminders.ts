import { MigrationInterface, QueryRunner } from "typeorm";

export class NoShowReportAndReminders1796486600000 implements MigrationInterface {
    name = "NoShowReportAndReminders1796486600000";

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "requests" ADD "no_show_reported_at" TIMESTAMP WITH TIME ZONE`);
        await queryRunner.query(`ALTER TABLE "requests" ADD "no_show_penalty" boolean NOT NULL DEFAULT false`);
        // Reputation reads penalised no-shows per borrower; only those rows are indexed.
        await queryRunner.query(
            `CREATE INDEX "IDX_requests_no_show_penalty" ON "requests" ("requesterId") WHERE "no_show_penalty" = true`
        );
        await queryRunner.query(`ALTER TYPE "public"."notifications_type_enum" ADD VALUE IF NOT EXISTS 'pickup_reminder'`);
        await queryRunner.query(`ALTER TYPE "public"."notifications_type_enum" ADD VALUE IF NOT EXISTS 'payment_reminder'`);
        await queryRunner.query(`ALTER TYPE "public"."notifications_type_enum" ADD VALUE IF NOT EXISTS 'no_show_reported'`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        // Postgres cannot drop enum values; the three notification types stay (unused) after a rollback.
        await queryRunner.query(`DROP INDEX "public"."IDX_requests_no_show_penalty"`);
        await queryRunner.query(`ALTER TABLE "requests" DROP COLUMN "no_show_penalty"`);
        await queryRunner.query(`ALTER TABLE "requests" DROP COLUMN "no_show_reported_at"`);
    }
}
