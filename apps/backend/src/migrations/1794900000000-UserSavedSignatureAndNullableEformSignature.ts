import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Adds private per-user saved signature columns on `users`, makes `eform_signatures.signatureData`
 * nullable for scanned paper approvals, and records signature mode (`how`) cleanly.
 */
export class UserSavedSignatureAndNullableEformSignature1794900000000 implements MigrationInterface {
    name = 'UserSavedSignatureAndNullableEformSignature1794900000000';

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "signaturePath" varchar`);
        await queryRunner.query(`ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "signatureUpdatedAt" timestamp`);
        await queryRunner.query(`ALTER TABLE "eform_signatures" ALTER COLUMN "signatureData" DROP NOT NULL`);
        await queryRunner.query(`ALTER TABLE "eform_signatures" ADD COLUMN IF NOT EXISTS "how" varchar(16)`);
        await queryRunner.query(
            `UPDATE "eform_signatures" SET "signatureData" = NULL, "how" = COALESCE("how", 'paper') WHERE "signatureData" = ''`,
        );
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        // Keep column/nullability changes intact in down() so existing user/paper signatures are not lost.
    }
}
