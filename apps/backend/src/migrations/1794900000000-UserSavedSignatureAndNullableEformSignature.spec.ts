import { QueryRunner } from 'typeorm';
import { UserSavedSignatureAndNullableEformSignature1794900000000 } from './1794900000000-UserSavedSignatureAndNullableEformSignature';

describe('UserSavedSignatureAndNullableEformSignature migration', () => {
    it('runs idempotent ALTER statements for user signatures and nullable eform_signatures', async () => {
        const queries: string[] = [];
        const query = jest.fn(async (sql: string) => {
            queries.push(sql);
            return [];
        });

        await new UserSavedSignatureAndNullableEformSignature1794900000000().up({ query } as unknown as QueryRunner);

        expect(queries.some((sql) => sql.includes('ADD COLUMN IF NOT EXISTS "signaturePath"'))).toBe(true);
        expect(queries.some((sql) => sql.includes('ADD COLUMN IF NOT EXISTS "signatureUpdatedAt"'))).toBe(true);
        expect(queries.some((sql) => sql.includes('ALTER TABLE "eform_signatures" ALTER COLUMN "signatureData" DROP NOT NULL'))).toBe(true);
        expect(queries.some((sql) => sql.includes('ADD COLUMN IF NOT EXISTS "how"'))).toBe(true);
        expect(queries.some((sql) => sql.includes('UPDATE "eform_signatures" SET "signatureData" = NULL'))).toBe(true);
    });

    it('uses a non-destructive down() handler', async () => {
        const query = jest.fn();
        await expect(
            new UserSavedSignatureAndNullableEformSignature1794900000000().down({ query } as unknown as QueryRunner),
        ).resolves.toBeUndefined();
        expect(query).not.toHaveBeenCalled();
    });
});
