import { MigrationInterface, QueryRunner } from 'typeorm';

const TABLE = '"eform_signed_uploads"';

/**
 * The end date printed on each uploaded signed form (YYYY-MM-DD, '' = the paper has none, null = not known). Every
 * version keeps its own: a paper sent after an access was given may be signed for another period than the one before.
 * Only a nullable column is added, so the previous app version keeps reading and writing every row.
 */
export class SignedUploadEndDate1795020000000 implements MigrationInterface {
    name = 'SignedUploadEndDate1795020000000';

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE ${TABLE} ADD COLUMN IF NOT EXISTS "signedEndDate" varchar(10)`);
    }

    public async down(): Promise<void> {
        // Nothing to undo: the previous version ignores the column, and dropping it would lose what ICT read on the paper.
    }
}
