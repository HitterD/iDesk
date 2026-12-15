import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { InstallDoneDto } from './install-done.dto';

const ITEM = '0b6d3c4e-1111-4222-8333-444455556677';
const SIGNATURE = 'data:image/png;base64,AAAA';

const check = async (over: Record<string, unknown> = {}) => {
    const dto = plainToInstance(InstallDoneDto, {
        assets: [{ itemId: ITEM, code: 'AST-0001' }],
        signatureData: SIGNATURE,
        photoUrl: '/uploads/install/a.jpg',
        notes: 'Unit sudah dipasang dan dites normal di meja kerja.',
        ...over,
    });
    return (await validate(dto, { whitelist: true, forbidNonWhitelisted: true })).length === 0;
};
const withCode = (code: string) => check({ assets: [{ itemId: ITEM, code }] });

describe('InstallDoneDto', () => {
    it('accepts a valid report', async () => {
        expect(await check()).toBe(true);
    });

    it('asset code: 4 to 128 characters of letters, digits, - and _', async () => {
        expect(await withCode('abc')).toBe(false);
        expect(await withCode('A'.repeat(129))).toBe(false);
        expect(await withCode('A'.repeat(128))).toBe(true);
        expect(await withCode('AST 0001')).toBe(false);
        expect(await withCode('AST/0001')).toBe(false);
        expect(await withCode('ast_0001-x')).toBe(true);
        expect(await withCode('  AST-0001  ')).toBe(true);
    });

    it('an empty list passes the shape check (the service decides: only a redo may send none), a bad unit id does not', async () => {
        expect(await check({ assets: [] })).toBe(true);
        expect(await check({ assets: [{ itemId: 'nope', code: 'AST-0001' }] })).toBe(false);
    });

    it('signature must be a PNG data URL of at most 300KB', async () => {
        expect(await check({ signatureData: 'data:image/jpeg;base64,AAAA' })).toBe(false);
        expect(await check({ signatureData: 'hello' })).toBe(false);
        expect(await check({ signatureData: `data:image/png;base64,${'A'.repeat(300 * 1024)}` })).toBe(false);
        expect(await check({ signatureData: undefined })).toBe(false);
    });

    it('photo is required and must be an uploaded image under /uploads (max 500)', async () => {
        expect(await check({ photoUrl: undefined })).toBe(false);
        expect(await check({ photoUrl: '' })).toBe(false);
        expect(await check({ photoUrl: '/uploads/install/a.jpg' })).toBe(true);
        expect(await check({ photoUrl: '/uploads/f47ac10b-58cc-4372-a567-0e02b2c3d479.png' })).toBe(true);
        expect(await check({ photoUrl: '/uploads/handover.webp' })).toBe(true);
        expect(await check({ photoUrl: 'https://idesk.example.com/uploads/a.jpg' })).toBe(false);
        expect(await check({ photoUrl: 'http://evil.example.com/a.jpg' })).toBe(false);
        expect(await check({ photoUrl: 'javascript:alert(1)' })).toBe(false);
        expect(await check({ photoUrl: '//evil.example.com/uploads/a.jpg' })).toBe(false);
        expect(await check({ photoUrl: '/uploads/../etc/passwd.jpg' })).toBe(false);
        expect(await check({ photoUrl: '/uploads/not-image.pdf' })).toBe(false);
        expect(await check({ photoUrl: `/uploads/${'a'.repeat(500)}.jpg` })).toBe(false);
    });

    it('requires resolution notes of at least 10 chars in all modes', async () => {
        expect(await check({ notes: undefined })).toBe(false);
        expect(await check({ notes: 'Terpasang' })).toBe(false);
        expect(await check({ withoutRequester: true, notes: 'Pemohon belum memilih jadwal, unit terpasang di meja', photoUrl: undefined, signatureData: undefined })).toBe(true);
        expect(await check({ withoutRequester: true, notes: 'Terpasang di lokasi', photoUrl: '', signatureData: undefined })).toBe(true);
        expect(await check({ withoutRequester: true, notes: undefined, photoUrl: undefined, signatureData: undefined })).toBe(false);
        expect(await check({ withoutRequester: true, notes: 'pendek', photoUrl: undefined, signatureData: undefined })).toBe(false);
        expect(await check({ withoutRequester: true, notes: 'Terpasang di meja', photoUrl: 'https://evil.com/a.jpg', signatureData: undefined })).toBe(false);
    });
});
