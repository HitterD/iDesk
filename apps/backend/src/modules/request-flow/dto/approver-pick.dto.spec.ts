import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ApproverPickDto } from './approver-pick.dto';

const USER = '0b6d3c4e-1111-4222-8333-444455556677';
const valid = async (body: Record<string, unknown>) =>
    (await validate(plainToInstance(ApproverPickDto, body), { whitelist: true, forbidNonWhitelisted: true })).length === 0;

describe('ApproverPickDto', () => {
    it('accepts a registered user with or without an edited job title', async () => {
        expect(await valid({ userId: USER })).toBe(true);
        expect(await valid({ userId: USER, jobTitle: 'Section Head QC' })).toBe(true);
        expect(await valid({ userId: USER, jobTitle: '' })).toBe(true);
    });

    it('rejects an edited job title that is not text or too long', async () => {
        expect(await valid({ userId: USER, jobTitle: 42 })).toBe(false);
        expect(await valid({ userId: USER, jobTitle: 'x'.repeat(121) })).toBe(false);
    });

    it('needs name and job title for a person typed by hand', async () => {
        expect(await valid({ name: 'Pak Hendra', jobTitle: 'Direktur' })).toBe(true);
        expect(await valid({ name: 'Pak Hendra' })).toBe(false);
        expect(await valid({ jobTitle: 'Direktur' })).toBe(false);
    });
});
