import { randomUUID } from 'crypto';
import { join } from 'path';
import { DataSource } from 'typeorm';

/**
 * A throwaway schema on TEST_DATABASE_URL holding the tables of every current entity, for specs that need real tables
 * on an empty database (the migration chain cannot start from one). `search_path` covers the raw SQL in services.
 */
export function isolatedPostgres(prefix: string) {
    const schema = `${prefix}_${randomUUID().replace(/-/g, '')}`;
    return {
        options: {
            type: 'postgres' as const,
            url: process.env.TEST_DATABASE_URL,
            schema,
            extra: { options: `-c search_path=${schema},public` },
            entities: [join(__dirname, '../src/**/*.entity.ts').replace(/\\/g, '/')],
        },
        async create(ds: DataSource): Promise<void> {
            await ds.query(`CREATE SCHEMA "${schema}"`);
            await ds.synchronize();
        },
        async drop(ds: DataSource): Promise<void> {
            await ds.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
        },
    };
}
