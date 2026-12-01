import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ApproveManagerDto } from './approve-manager1.dto';

const VALID_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

const errorProps = async (body: object) =>
    (await validate(plainToInstance(ApproveManagerDto, body) as object, { whitelist: true, forbidNonWhitelisted: true }))
        .map((err) => err.property);

describe('ApproveManagerDto validation (Bug 1)', () => {
    it('rejects APPROVE without a valid PNG data URL signature', async () => {
        expect(await errorProps({ action: 'APPROVE', signatureData: '' })).toContain('signatureData');
        expect(await errorProps({ action: 'APPROVE', signatureData: 'not-a-png' })).toContain('signatureData');
        expect(await errorProps({ action: 'APPROVE' })).toContain('signatureData');
    });

    it('rejects unknown actions outside APPROVE | REJECT', async () => {
        expect(await errorProps({ action: 'BYPASS', signatureData: VALID_PNG })).toContain('action');
    });

    it('accepts APPROVE with valid PNG and accepts REJECT without signature', async () => {
        expect(await errorProps({ action: 'APPROVE', signatureData: VALID_PNG })).toEqual([]);
        expect(await errorProps({ action: 'REJECT', rejectionReason: 'Tidak sesuai' })).toEqual([]);
    });
});
