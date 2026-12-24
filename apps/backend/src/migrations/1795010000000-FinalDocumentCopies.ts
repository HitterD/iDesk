import { MigrationInterface, QueryRunner } from 'typeorm';

const TABLE = '"request_document_revisions"';

/**
 * The final document of an E-Form: how it was made (printed on the signed scan, or two pages), from which signed form,
 * why it was corrected, and the encrypted copy that carries the password. `finalPdfName` stays the copy everyone may
 * read. Only nullable columns are added, so the previous app version keeps reading and writing every row.
 */
export class FinalDocumentCopies1795010000000 implements MigrationInterface {
    name = 'FinalDocumentCopies1795010000000';

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE ${TABLE} ADD COLUMN IF NOT EXISTS "fullPdfName" varchar`);
        await queryRunner.query(`ALTER TABLE ${TABLE} ADD COLUMN IF NOT EXISTS "documentForm" varchar(16)`);
        await queryRunner.query(`ALTER TABLE ${TABLE} ADD COLUMN IF NOT EXISTS "correctionReason" text`);
        await queryRunner.query(`ALTER TABLE ${TABLE} ADD COLUMN IF NOT EXISTS "signedFormSource" jsonb`);
    }

    public async down(): Promise<void> {
        // Nothing to undo: the previous version ignores these columns, and dropping them would lose the only pointer to
        // the encrypted copies and the correction reasons.
    }
}
