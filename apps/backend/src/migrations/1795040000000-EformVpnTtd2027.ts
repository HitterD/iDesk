import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * E-Form VPN 2027 (BIGIS 1093): additive per-request rule marker and Kadiv slot on `request_flows`.
 * - `signerRuleVersion`: NULL = legacy rule (2 columns / old policy), 'VPN_2027' = 3 columns (Kadep, Kadiv, GM).
 * - Slot mapping for 'VPN_2027': `manager*` = Kadep, `kadiv*` = Kadiv, `gm*` = GM.
 * - No backfill and no PG enum changes: old tickets stay NULL and the previous app version keeps writing safely.
 */
export class EformVpnTtd20271795040000000 implements MigrationInterface {
    name = 'EformVpnTtd20271795040000000';

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "request_flows" ADD COLUMN IF NOT EXISTS "signerRuleVersion" varchar(16)`);
        await queryRunner.query(`ALTER TABLE "request_flows" ADD COLUMN IF NOT EXISTS "kadivId" uuid`);
        await queryRunner.query(`ALTER TABLE "request_flows" ADD COLUMN IF NOT EXISTS "kadivName" varchar(120)`);
        await queryRunner.query(`ALTER TABLE "request_flows" ADD COLUMN IF NOT EXISTS "kadivJobTitle" varchar(120)`);
        await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_request_flows_kadivId" ON "request_flows" ("kadivId")`);
    }

    public async down(): Promise<void> {
        // Safe rollback: previous app versions ignore these nullable columns; dropping them would lose VPN_2027 signer data.
    }
}
