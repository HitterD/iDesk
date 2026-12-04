import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Adds the simple wet-signature upload flow:
 * - AWAITING_SIGNED_UPLOAD status on eform_requests_status_enum
 * - approvalMode (default IN_APP so existing rows keep legacy behavior) & signedUploadReminderSentAt
 * - eform_signed_uploads table for versioned private uploads (1-3 files per version)
 */
export class EformSimpleUploadFlow1794930000000 implements MigrationInterface {
    name = 'EformSimpleUploadFlow1794930000000';

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(
            `ALTER TYPE "eform_requests_status_enum" ADD VALUE IF NOT EXISTS 'AWAITING_SIGNED_UPLOAD'`,
        );
        await queryRunner.query(
            `ALTER TABLE "eform_requests" ADD COLUMN IF NOT EXISTS "approvalMode" varchar(16) NOT NULL DEFAULT 'IN_APP'`,
        );
        await queryRunner.query(
            `ALTER TABLE "eform_requests" ADD COLUMN IF NOT EXISTS "signedUploadReminderSentAt" timestamptz`,
        );
        await queryRunner.query(`CREATE TABLE IF NOT EXISTS "eform_signed_uploads" (
            "id" uuid NOT NULL DEFAULT uuid_generate_v4() PRIMARY KEY,
            "eformRequestId" uuid NOT NULL REFERENCES "eform_requests"("id") ON DELETE CASCADE,
            "version" int NOT NULL,
            "uploadedById" uuid NOT NULL,
            "status" varchar(32) NOT NULL DEFAULT 'PENDING_REVIEW',
            "revisionReason" text,
            "reviewedById" uuid,
            "reviewedAt" timestamptz,
            "files" jsonb NOT NULL,
            "createdAt" timestamptz NOT NULL DEFAULT now(),
            CONSTRAINT "UQ_eform_signed_uploads_request_version" UNIQUE ("eformRequestId", "version")
        )`);
        await queryRunner.query(
            `CREATE INDEX IF NOT EXISTS "IDX_eform_signed_uploads_eformRequestId" ON "eform_signed_uploads" ("eformRequestId")`,
        );
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(
            `UPDATE "eform_requests" SET "status" = 'PENDING_ICT' WHERE "status" = 'AWAITING_SIGNED_UPLOAD'`,
        );
        await queryRunner.query(`DROP INDEX IF EXISTS "IDX_eform_signed_uploads_eformRequestId"`);
        await queryRunner.query(`DROP TABLE IF EXISTS "eform_signed_uploads"`);
        await queryRunner.query(`ALTER TABLE "eform_requests" DROP COLUMN IF EXISTS "signedUploadReminderSentAt"`);
        await queryRunner.query(`ALTER TABLE "eform_requests" DROP COLUMN IF EXISTS "approvalMode"`);
        // Enum value AWAITING_SIGNED_UPLOAD is kept as removing enum values requires type replacement.
    }
}
