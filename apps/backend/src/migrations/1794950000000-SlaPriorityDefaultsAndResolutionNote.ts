import { MigrationInterface, QueryRunner } from 'typeorm';
import { DEFAULT_SLA_CONFIGS } from '../modules/sla-config/sla-defaults';

/**
 * BIGIS #51:
 * 1. Upsert the 4 priority rows in `sla_configs` to the approved working-hour defaults
 *    (LOW 10 HK / 2 HK, MEDIUM 7 HK / 2 HK, HIGH 4 HK / 1 HK, CRITICAL 4 HK / 4 jam; all businessHoursOnly = true).
 *    Existing ticket `slaTarget` values are intentionally NOT recalculated.
 * 2. Add nullable `tickets.resolutionNote` (text) and backfill historical resolved/closed tickets
 *    from systemEvent reason/notes (or resolved reply text); tickets without a recorded note stay NULL.
 */
export class SlaPriorityDefaultsAndResolutionNote1794950000000 implements MigrationInterface {
    name = 'SlaPriorityDefaultsAndResolutionNote1794950000000';

    public async up(queryRunner: QueryRunner): Promise<void> {
        const valuesSql = DEFAULT_SLA_CONFIGS
            .map((cfg) => `('${cfg.priority}', ${cfg.resolutionTimeMinutes}, ${cfg.responseTimeMinutes}, ${cfg.businessHoursOnly})`)
            .join(',\n                ');

        await queryRunner.query(`
            INSERT INTO "sla_configs" ("priority", "resolutionTimeMinutes", "responseTimeMinutes", "businessHoursOnly")
            VALUES
                ${valuesSql}
            ON CONFLICT ("priority") DO UPDATE SET
                "resolutionTimeMinutes" = EXCLUDED."resolutionTimeMinutes",
                "responseTimeMinutes" = EXCLUDED."responseTimeMinutes",
                "businessHoursOnly" = EXCLUDED."businessHoursOnly"
        `);

        await queryRunner.query(`
            ALTER TABLE "tickets"
            ADD COLUMN IF NOT EXISTS "resolutionNote" text NULL
        `);

        await queryRunner.query(`
            UPDATE "tickets" t
            SET "resolutionNote" = src.note
            FROM (
                SELECT DISTINCT ON (m."ticketId")
                    m."ticketId",
                    COALESCE(
                        NULLIF(BTRIM(m."systemEvent"->>'reason'), ''),
                        NULLIF(BTRIM(m."systemEvent"->'hardwareRequest'->>'notes'), ''),
                        NULLIF(BTRIM(m."systemEvent"->'eformRequest'->>'notes'), ''),
                        NULLIF(BTRIM(SUBSTRING(m."content" FROM 'Tindakan & Solusi:\\s*([\\s\\S]+)$')), '')
                    ) AS note
                FROM "ticket_messages" m
                WHERE (
                    m."isSystemMessage" = true
                    AND m."systemEvent" IS NOT NULL
                    AND EXISTS (
                        SELECT 1
                        FROM jsonb_array_elements(COALESCE(m."systemEvent"->'changes', '[]'::jsonb)) ch
                        WHERE ch->>'field' = 'status' AND ch->>'to' = 'RESOLVED'
                    )
                    AND COALESCE(
                        NULLIF(BTRIM(m."systemEvent"->>'reason'), ''),
                        NULLIF(BTRIM(m."systemEvent"->'hardwareRequest'->>'notes'), ''),
                        NULLIF(BTRIM(m."systemEvent"->'eformRequest'->>'notes'), '')
                    ) IS NOT NULL
                ) OR (
                    m."isSystemMessage" = false
                    AND m."content" LIKE '%Tiket Dinyatakan Selesai (Resolved)%Tindakan & Solusi:%'
                    AND NULLIF(BTRIM(SUBSTRING(m."content" FROM 'Tindakan & Solusi:\\s*([\\s\\S]+)$')), '') IS NOT NULL
                )
                ORDER BY
                    m."ticketId",
                    CASE WHEN m."isSystemMessage" = true THEN 0 ELSE 1 END ASC,
                    m."createdAt" DESC
            ) src
            WHERE t."id" = src."ticketId"
              AND t."resolutionNote" IS NULL
              AND (t."status" IN ('RESOLVED', 'CLOSED') OR t."resolvedAt" IS NOT NULL)
        `);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`
            ALTER TABLE "tickets"
            DROP COLUMN IF EXISTS "resolutionNote"
        `);
    }
}
