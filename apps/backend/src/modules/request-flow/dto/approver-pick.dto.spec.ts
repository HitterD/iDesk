import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { EFormType } from '../../eform-request/entities/eform-request.entity';
import { ApproverPickDto } from './approver-pick.dto';
import { CreateEformTicketDto } from './create-eform-ticket.dto';
import { PreviewEformPdfDto } from './preview-eform-pdf.dto';

const USER = '0b6d3c4e-1111-4222-8333-444455556677';
const valid = async (body: Record<string, unknown>) =>
    (await validate(plainToInstance(ApproverPickDto, body), { whitelist: true, forbidNonWhitelisted: true })).length === 0;
const validCreate = async (body: Record<string, unknown>) =>
    (await validate(plainToInstance(CreateEformTicketDto, body), { whitelist: true, forbidNonWhitelisted: true })).length === 0;
const validPreview = async (body: Record<string, unknown>) =>
    (await validate(plainToInstance(PreviewEformPdfDto, body), { whitelist: true, forbidNonWhitelisted: true })).length === 0;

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

describe('CreateEformTicketDto & PreviewEformPdfDto (VPN 2027)', () => {
    const baseCreate = {
        formType: EFormType.VPN,
        startDate: '2027-01-10',
        formData: { kebutuhanAkses: 'Remote ERP' },
        termsAccepted: true,
    };

    it('accepts optional kadiv on create and preview DTOs', async () => {
        expect(await validCreate({ ...baseCreate, kadiv: { userId: USER } })).toBe(true);
        expect(await validCreate({ ...baseCreate, kadiv: { name: 'Pak Kadiv', jobTitle: 'Kepala Divisi' } })).toBe(true);
        expect(await validPreview({ formType: EFormType.VPN, kadiv: { userId: USER } })).toBe(true);
    });

    it('rejects client-supplied signerRuleVersion under forbidNonWhitelisted', async () => {
        expect(await validCreate({ ...baseCreate, signerRuleVersion: 'LEGACY' })).toBe(false);
        expect(await validPreview({ formType: EFormType.VPN, signerRuleVersion: 'VPN_2027' })).toBe(false);
    });
});
