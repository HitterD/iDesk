import { Logger } from '@nestjs/common';
import { QueryRunner } from 'typeorm';
import { SlaPriorityDefaultsAndResolutionNote1794950000000 } from './1794950000000-SlaPriorityDefaultsAndResolutionNote';
import { DEFAULT_SLA_CONFIGS } from '../modules/sla-config/sla-defaults';

describe('SlaPriorityDefaultsAndResolutionNote migration', () => {
    it('logs old SLA values, ensures unique priority index, upserts all 4 SLA defaults, adds resolutionNote, and truncates backfill to 1000 chars', async () => {
        const previousRows = [
            { priority: 'CRITICAL', resolutionTimeMinutes: 240, responseTimeMinutes: 60, businessHoursOnly: false },
            { priority: 'HIGH', resolutionTimeMinutes: 480, responseTimeMinutes: 120, businessHoursOnly: true },
        ];
        const queries: string[] = [];
        const query = jest.fn(async (sql: string) => {
            queries.push(sql);
            return sql.includes('FROM "sla_configs"') ? previousRows : [];
        });
        const logSpy = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);

        try {
            await new SlaPriorityDefaultsAndResolutionNote1794950000000().up({ query } as unknown as QueryRunner);

            expect(query).toHaveBeenCalledTimes(5);

            const [selectOldSql, uniqueIdxSql, slaSql, alterSql, backfillSql] = queries;
            expect(selectOldSql).toContain('FROM "sla_configs"');
            expect(logSpy).toHaveBeenCalledWith(expect.stringContaining(JSON.stringify(previousRows)));

            expect(uniqueIdxSql).toContain('CREATE UNIQUE INDEX "UQ_sla_configs_priority" ON "sla_configs" ("priority")');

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
            expect(backfillSql).toContain('CHAR_LENGTH(src.note) > 1000');
            expect(backfillSql).toContain(`LEFT(src.note, 997) || '...'`);
            expect(backfillSql).toContain(`t."resolutionNote" IS NULL`);
            expect(backfillSql).toContain(`ch->>'field' = 'status' AND ch->>'to' = 'RESOLVED'`);
            expect(backfillSql).not.toContain('slaTarget');
        } finally {
            logSpy.mockRestore();
        }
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
