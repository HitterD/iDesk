import type { MigrationInterface, QueryRunner } from 'typeorm';

export class AddRequestFinalPdfSnapshot1794920000000 implements MigrationInterface {
    async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query('ALTER TABLE "request_document_revisions" ADD COLUMN IF NOT EXISTS "finalPdfName" varchar');
    }

    async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query('ALTER TABLE "request_document_revisions" DROP COLUMN IF EXISTS "finalPdfName"');
    }
}
