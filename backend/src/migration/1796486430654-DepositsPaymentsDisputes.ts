import { MigrationInterface, QueryRunner } from "typeorm";

export class DepositsPaymentsDisputes1796486430654 implements MigrationInterface {
    name = 'DepositsPaymentsDisputes1796486430654'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TYPE "public"."payments_status_enum" AS ENUM('CREATED', 'CAPTURED', 'SETTLED', 'RETURNED', 'FAILED')`);
        await queryRunner.query(`CREATE TABLE "payments" ("id" SERIAL NOT NULL, "razorpay_order_id" character varying(64) NOT NULL, "razorpay_payment_id" character varying(64), "amount_paise" integer NOT NULL, "currency" character varying(3) NOT NULL DEFAULT 'INR', "status" "public"."payments_status_enum" NOT NULL DEFAULT 'CREATED', "refund_target_paise" integer NOT NULL DEFAULT '0', "owner_share_paise" integer NOT NULL DEFAULT '0', "refunded_paise" integer NOT NULL DEFAULT '0', "refund_error" text, "owner_paid_out_at" TIMESTAMP WITH TIME ZONE, "owner_payout_note" text, "captured_at" TIMESTAMP WITH TIME ZONE, "settled_at" TIMESTAMP WITH TIME ZONE, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "request_id" integer, CONSTRAINT "UQ_6893f3785b8358418f32b74038c" UNIQUE ("razorpay_order_id"), CONSTRAINT "UQ_e7d1bec5311dcddd28c50547e82" UNIQUE ("razorpay_payment_id"), CONSTRAINT "PK_197ab7af18c93fbb0c9b28b4a59" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "IDX_payments_owner_due" ON "payments" ("owner_share_paise") WHERE "owner_share_paise" > 0 AND "owner_paid_out_at" IS NULL`);
        await queryRunner.query(`CREATE INDEX "IDX_payments_request" ON "payments" ("request_id") `);
        await queryRunner.query(`CREATE UNIQUE INDEX "UQ_payments_one_held_per_request" ON "payments" ("request_id") WHERE "status" IN ('CAPTURED','SETTLED')`);
        await queryRunner.query(`ALTER TABLE "resources" ADD "security_deposit_amount" numeric(10,2)`);
        await queryRunner.query(`ALTER TABLE "requests" ADD "status_reason" character varying(200)`);
        await queryRunner.query(`ALTER TABLE "disputes" ADD "kind" character varying(20) NOT NULL DEFAULT 'OTHER'`);
        await queryRunner.query(`ALTER TABLE "disputes" ADD "evidence_urls" text array NOT NULL DEFAULT '{}'`);
        await queryRunner.query(`ALTER TABLE "disputes" ADD "response_due_at" TIMESTAMP WITH TIME ZONE`);
        await queryRunner.query(`ALTER TABLE "disputes" ADD "response_text" text`);
        await queryRunner.query(`ALTER TABLE "disputes" ADD "response_evidence_urls" text array NOT NULL DEFAULT '{}'`);
        await queryRunner.query(`ALTER TABLE "disputes" ADD "responded_at" TIMESTAMP WITH TIME ZONE`);
        await queryRunner.query(`ALTER TABLE "disputes" ADD "proposed_owner_percent" smallint`);
        await queryRunner.query(`ALTER TABLE "disputes" ADD "resolved_owner_percent" smallint`);
        await queryRunner.query(`ALTER TABLE "disputes" ADD "resolution" character varying(20)`);
        await queryRunner.query(`ALTER TABLE "disputes" ADD "resolved_at" TIMESTAMP WITH TIME ZONE`);
        await queryRunner.query(`ALTER TABLE "disputes" ADD "proposedById" integer`);
        await queryRunner.query(`ALTER TABLE "disputes" ADD "resolvedById" integer`);
        // Enum values are only ADDED (never rewritten): the partial indexes on requests.status stay untouched.
        await queryRunner.query(`ALTER TYPE "public"."requests_status_enum" ADD VALUE IF NOT EXISTS 'EXPIRED' AFTER 'CANCELLED'`);
        await queryRunner.query(`ALTER TYPE "public"."notifications_type_enum" ADD VALUE IF NOT EXISTS 'deposit_refunded'`);
        await queryRunner.query(`ALTER TYPE "public"."notifications_type_enum" ADD VALUE IF NOT EXISTS 'request_expired'`);
        await queryRunner.query(`ALTER TYPE "public"."notifications_type_enum" ADD VALUE IF NOT EXISTS 'settlement_proposed'`);
        await queryRunner.query(`ALTER TABLE "payments" ADD CONSTRAINT "FK_d64a7332add491c29e75412b627" FOREIGN KEY ("request_id") REFERENCES "requests"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "disputes" ADD CONSTRAINT "FK_8c3ddeac2348f4ca6e17d86994e" FOREIGN KEY ("proposedById") REFERENCES "users"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "disputes" ADD CONSTRAINT "FK_00ac6d80806ccdd62cf9c159785" FOREIGN KEY ("resolvedById") REFERENCES "users"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "disputes" DROP CONSTRAINT "FK_00ac6d80806ccdd62cf9c159785"`);
        await queryRunner.query(`ALTER TABLE "disputes" DROP CONSTRAINT "FK_8c3ddeac2348f4ca6e17d86994e"`);
        await queryRunner.query(`ALTER TABLE "payments" DROP CONSTRAINT "FK_d64a7332add491c29e75412b627"`);
        // Postgres cannot drop enum values: 'EXPIRED' (requests.status) and the three new notification types stay in
        // place, unused. Rows holding them would block a manual cleanup, so they are left alone on purpose.
        await queryRunner.query(`ALTER TABLE "disputes" DROP COLUMN "resolvedById"`);
        await queryRunner.query(`ALTER TABLE "disputes" DROP COLUMN "proposedById"`);
        await queryRunner.query(`ALTER TABLE "disputes" DROP COLUMN "resolved_at"`);
        await queryRunner.query(`ALTER TABLE "disputes" DROP COLUMN "resolution"`);
        await queryRunner.query(`ALTER TABLE "disputes" DROP COLUMN "resolved_owner_percent"`);
        await queryRunner.query(`ALTER TABLE "disputes" DROP COLUMN "proposed_owner_percent"`);
        await queryRunner.query(`ALTER TABLE "disputes" DROP COLUMN "responded_at"`);
        await queryRunner.query(`ALTER TABLE "disputes" DROP COLUMN "response_evidence_urls"`);
        await queryRunner.query(`ALTER TABLE "disputes" DROP COLUMN "response_text"`);
        await queryRunner.query(`ALTER TABLE "disputes" DROP COLUMN "response_due_at"`);
        await queryRunner.query(`ALTER TABLE "disputes" DROP COLUMN "evidence_urls"`);
        await queryRunner.query(`ALTER TABLE "disputes" DROP COLUMN "kind"`);
        await queryRunner.query(`ALTER TABLE "requests" DROP COLUMN "status_reason"`);
        await queryRunner.query(`ALTER TABLE "resources" DROP COLUMN "security_deposit_amount"`);
        await queryRunner.query(`DROP INDEX "public"."UQ_payments_one_held_per_request"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_payments_request"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_payments_owner_due"`);
        await queryRunner.query(`DROP TABLE "payments"`);
        await queryRunner.query(`DROP TYPE "public"."payments_status_enum"`);
    }

}
