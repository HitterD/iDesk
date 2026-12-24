import { MigrationInterface, QueryRunner } from 'typeorm';

const TABLE = '"eform_credentials"';
const PASSWORD_COLUMNS = ['encryptedPassword', 'passwordIv', 'passwordAuthTag'] as const;

/**
 * "Password lama tetap berlaku": access can be recorded without a new password. Only adds a column with a default and
 * loosens NOT NULL, so the previous app version keeps reading and writing every row that has a password.
 */
export class EformCredentialPasswordKept1795000000000 implements MigrationInterface {
    name = 'EformCredentialPasswordKept1795000000000';

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE ${TABLE} ADD COLUMN IF NOT EXISTS "passwordKept" boolean NOT NULL DEFAULT false`);
        for (const column of PASSWORD_COLUMNS) {
            await queryRunner.query(`ALTER TABLE ${TABLE} ALTER COLUMN "${column}" DROP NOT NULL`);
        }
    }

    public async down(): Promise<void> {
        // Nothing to undo: the previous version works with these columns, and putting NOT NULL back would fail (or cost
        // data) as soon as one row was saved without a password.
    }
}
