import { QueryRunner } from 'typeorm';
import { SlaPriorityDefaultsAndResolutionNote1794950000000 } from './1794950000000-SlaPriorityDefaultsAndResolutionNote';
import { DEFAULT_SLA_CONFIGS } from '../modules/sla-config/sla-defaults';

describe('SlaPriorityDefaultsAndResolutionNote migration', () => {
    it('upserts all 4 SLA defaults (including CRITICAL with businessHoursOnly=true), adds resolutionNote, and backfills without recalculating ticket slaTarget', async () => {
        const queries: string[] = [];
        const query = jest.fn(async (sql: string) => {
            queries.push(sql);
            return [];
        });

        await new SlaPriorityDefaultsAndResolutionNote1794950000000().up({ query } as unknown as QueryRunner);

        expect(query).toHaveBeenCalledTimes(3);

        const [slaSql, alterSql, backfillSql] = queries;
        expect(slaSql).toContain('INSERT INTO "sla_configs"');
        expect(slaSql).toContain('ON CONFLICT ("priority") DO UPDATE');
        for (const cfg of DEFAULT_SLA_CONFIGS) {
            expect(slaSql).toContain(`('${cfg.priority}', ${cfg.resolutionTimeMinutes}, ${cfg.responseTimeMinutes}, ${cfg.businessHoursOnly})`);
        }
        // Existing ticket slaTarget must not be touched
        expect(slaSql).not.toContain('slaTarget');

        expect(alterSql).toContain('ALTER TABLE "tickets"');
        expect(alterSql).toContain('ADD COLUMN IF NOT EXISTS "resolutionNote" text NULL');

        expect(backfillSql).toContain('UPDATE "tickets" t');
        expect(backfillSql).toContain('"resolutionNote" = src.note');
        expect(backfillSql).toContain(`t."resolutionNote" IS NULL`);
        expect(backfillSql).toContain(`ch->>'field' = 'status' AND ch->>'to' = 'RESOLVED'`);
        expect(backfillSql).not.toContain('slaTarget');
    });

    it('drops resolutionNote on down()', async () => {
        const queries: string[] = [];
        const query = jest.fn(async (sql: string) => {
            queries.push(sql);
            return [];
        });

        await new SlaPriorityDefaultsAndResolutionNote1794950000000().down({ query } as unknown as QueryRunner);

        expect(queries).toHaveLength(1);
        expect(queries[0]).toContain('DROP COLUMN IF EXISTS "resolutionNote"');
    });
});
