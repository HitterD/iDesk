import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Ticket search (ticket-search.util.ts) matches every word with ILIKE '%word%' on the title,
 * description, ticket number and the requester's NIK. Trigram indexes let Postgres answer that
 * without reading the whole tickets table (counting results went from about 0.7 s to under
 * 25 ms on 150k tickets). The Indonesian full-text index is no longer used by any query.
 */
export class AddTicketSearchTrigramIndexes1794970000000 implements MigrationInterface {
    name = 'AddTicketSearchTrigramIndexes1794970000000';

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE EXTENSION IF NOT EXISTS pg_trgm`);
        await queryRunner.query(`CREATE INDEX IF NOT EXISTS "idx_tickets_title_trgm" ON "tickets" USING gin ("title" gin_trgm_ops)`);
        await queryRunner.query(`CREATE INDEX IF NOT EXISTS "idx_tickets_description_trgm" ON "tickets" USING gin ("description" gin_trgm_ops)`);
        await queryRunner.query(`CREATE INDEX IF NOT EXISTS "idx_tickets_number_trgm" ON "tickets" USING gin ("ticketNumber" gin_trgm_ops)`);
        await queryRunner.query(`CREATE INDEX IF NOT EXISTS "idx_user_employee_id_trgm" ON "users" USING gin ("employeeId" gin_trgm_ops)`);
        await queryRunner.query(`DROP INDEX IF EXISTS idx_tickets_search_vector`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`DROP INDEX IF EXISTS "idx_user_employee_id_trgm"`);
        await queryRunner.query(`DROP INDEX IF EXISTS "idx_tickets_number_trgm"`);
        await queryRunner.query(`DROP INDEX IF EXISTS "idx_tickets_description_trgm"`);
        await queryRunner.query(`DROP INDEX IF EXISTS "idx_tickets_title_trgm"`);
        await queryRunner.query(`
            CREATE INDEX IF NOT EXISTS idx_tickets_search_vector
            ON tickets USING GIN (to_tsvector('indonesian', COALESCE(title, '') || ' ' || COALESCE(description, '')))
        `);
    }
}
