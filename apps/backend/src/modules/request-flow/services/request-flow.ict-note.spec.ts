import { EFormCredential } from '../../eform-request/entities/eform-credential.entity';
import { EFormRequest, EFormStatus, EFormType } from '../../eform-request/entities/eform-request.entity';
import { TicketStatus } from '../../ticketing/entities/ticket.entity';
import { UserRole } from '../../users/enums/user-role.enum';
import type { FulfillDto } from '../dto/fulfill.dto';
import type { FlowContext } from './request-flow-reader';
import { RequestFlowQueryService } from './request-flow-query.service';
import { RequestFulfillFlowService } from './request-fulfill-flow.service';

const TID = '0b6d3c4e-1111-4222-8333-444455556677';
const IT = { userId: 'it-1', role: UserRole.AGENT_OPERATIONAL_SUPPORT, siteId: 'site-1', fullName: 'Bagas' };
const NOTE = 'Pakai jaringan kantor dulu.\nLalu ganti password.';
const OLD = 'Catatan pertama dari ICT';
const ALL_TYPES = Object.values(EFormType);
const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

function context(formType: EFormType, formData: Record<string, unknown> = {}, status = EFormStatus.PENDING_ICT): FlowContext {
    return {
        flow: { id: 'flow-1', ticketId: TID, kind: 'EFORM', route: 'MANAGER_GM', managerId: 'mgr-1', gmId: 'gm-1', returnedReason: null, rescheduleCount: 0, documentVersion: 3 } as never,
        ticket: { id: TID, ticketNumber: 'T-1', siteId: 'site-1', status: TicketStatus.IN_PROGRESS } as never,
        kind: 'EFORM', requesterId: 'req-1', requesterName: 'Leony', number: 'F/1', hardware: null,
        eform: { id: 'ef-1', formType, status, approvalMode: 'IN_APP', siteId: 'site-1', formData: { alasan: 'WFH', sampaiTanggal: inDays(60), ...formData } } as never,
        signed: { manager: true, gm: true }, phase: 'other', step: null, approverId: null,
    };
}

/** Gives the access and returns what was written: the e-form's answers and the credential rows. */
async function give(ctx: FlowContext, dto: Partial<FulfillDto>, stored: Record<string, unknown> | null = null) {
    const manager = {
        save: jest.fn(async (_e: unknown, v: unknown) => v), create: jest.fn((_e: unknown, v: unknown) => v),
        update: jest.fn(async (..._a: unknown[]) => undefined), delete: jest.fn(async () => undefined),
        findOne: jest.fn(async () => stored), exists: jest.fn(async () => Boolean(stored)), find: jest.fn(async () => []),
    };
    const tellWithin = jest.fn(async (..._a: unknown[]) => async () => undefined);
    const crypto = { encrypt: (v: string) => ({ ciphertext: `enc(${v})`, iv: 'iv', authTag: 'tag' }), decryptPassword: (row: { encryptedPassword?: string | null }) => {
        if (row.encryptedPassword === 'rusak') throw new Error('Unsupported state or unable to authenticate data');
        return (row.encryptedPassword ?? '').replace(/^enc\(|\)$/g, '');
    } };
    const tellRequester = jest.fn(async (..._a: unknown[]) => undefined);
    const service = new RequestFulfillFlowService(
        { transaction: (cb: (m: unknown) => unknown) => cb(manager), manager } as never, { load: async () => ctx } as never, crypto as never,
        { bump: jest.fn(async () => 4) } as never, { tellWithin } as never, { tellRequester } as never, { logAsync: jest.fn() } as never, {} as never,
    );
    await service.fulfill(IT, TID, { signatureData: 'data:image/png;base64,AAAA', ...dto } as FulfillDto);
    const written = (calls: unknown[][], entity: unknown) => calls.filter(([e]) => e === entity).map((call) => call[call.length - 1] as Record<string, any>);
    return {
        formData: written(manager.update.mock.calls, EFormRequest)[0].formData as Record<string, unknown>,
        credential: [...written(manager.save.mock.calls, EFormCredential), ...written(manager.update.mock.calls, EFormCredential)][0],
        chat: (tellWithin.mock.calls[0][2] as { text: string }).text,
        notice: JSON.stringify(tellRequester.mock.calls[0].slice(1)),
    };
}

const accessOf = (formType: EFormType): Partial<FulfillDto> => (formType === EFormType.VPN || formType === EFormType.EMAIL
    ? { mode: 'CREDENTIALS', username: 'leony', password: 'S3cret!x', server: 'vpn.example.com' }
    : { mode: 'NO_CREDENTIALS' });

const view = (ctx: FlowContext, viewer: { userId: string; role: UserRole; siteId: string | null }) => new RequestFlowQueryService(
    { manager: { find: async () => [], count: async () => 0 } } as never,
    { load: async () => ctx, snapshot: (work: (m: unknown) => unknown) => work({ find: async () => [] }) } as never,
).view(viewer, TID);

describe('"Catatan untuk pemohon"', () => {
    describe.each(ALL_TYPES)('%s', (formType) => {
        it('is stored in the same place, and never in the chat or the notice', async () => {
            const { formData, chat, notice } = await give(context(formType), { ...accessOf(formType), note: NOTE });
            expect(formData.fulfillmentNotes).toBe(NOTE);
            expect(chat + notice).not.toContain('jaringan kantor');
        });

        it('stays when the access is given again without a new one, and gives way to a new one', async () => {
            const earlier = { fulfillmentNotes: OLD, accessIssue: { note: 'x', byName: 'y', at: 'z' } };
            const again = accessOf(formType);
            // Without credentials and without a form the note is required, so there is always a new one.
            if (again.mode === 'CREDENTIALS') expect((await give(context(formType, earlier), again)).formData.fulfillmentNotes).toBe(OLD);
            expect((await give(context(formType, earlier), { ...again, note: NOTE })).formData.fulfillmentNotes).toBe(NOTE);
        });

        it.each([
            ['pemohon', { userId: 'req-1', role: UserRole.USER, siteId: 'site-9' }],
            ['pemohon berperan MANAGER', { userId: 'req-1', role: UserRole.MANAGER, siteId: 'site-1' }],
            ['ICT', { userId: 'it-1', role: UserRole.AGENT, siteId: 'site-1' }],
            ['ADMIN', { userId: 'adm', role: UserRole.ADMIN, siteId: null }],
        ])('%s gets it from the server', async (_name, viewer) => {
            const { eform } = await view(context(formType, { fulfillmentNotes: NOTE }, EFormStatus.CONFIRMED), viewer);
            expect(eform!.ictNote).toBe(NOTE);
            expect(eform!.fields).not.toHaveProperty('fulfillmentNotes');
        });

        it.each([
            ['atasan', { userId: 'mgr-1', role: UserRole.USER, siteId: 'site-1' }],
            ['atasan berperan MANAGER', { userId: 'mgr-1', role: UserRole.MANAGER, siteId: 'site-1' }],
            ['GM', { userId: 'gm-1', role: UserRole.USER, siteId: 'site-2' }],
            ['MANAGER', { userId: 'other', role: UserRole.MANAGER, siteId: 'site-1' }],
        ])('%s does not', async (_name, viewer) => {
            const answer = await view(context(formType, { fulfillmentNotes: NOTE }, EFormStatus.CONFIRMED), viewer);
            expect(JSON.stringify(answer)).not.toContain('jaringan kantor');
            expect(answer.eform).not.toHaveProperty('ictNote');
        });
    });

    it('without a note there is no field at all', async () => {
        const { eform } = await view(context(EFormType.WEBSITE, {}, EFormStatus.CONFIRMED), { userId: 'req-1', role: UserRole.USER, siteId: 'site-1' });
        expect(eform).not.toHaveProperty('ictNote');
    });

    it('"Perbaiki akses" keeps the note beside the credentials too, also one only stored there', async () => {
        const stored = { notes: OLD, encryptedPassword: 'enc(lama)' };
        const kept = await give(context(EFormType.VPN), accessOf(EFormType.VPN), stored);
        expect(kept.credential).toMatchObject({ notes: OLD, encryptedPassword: 'enc(S3cret!x)' });
        expect(kept.formData).not.toHaveProperty('fulfillmentNotes');
        expect((await give(context(EFormType.VPN), { ...accessOf(EFormType.VPN), note: NOTE }, stored)).credential.notes).toBe(NOTE);
        expect((await give(context(EFormType.EMAIL), { mode: 'NO_CREDENTIALS', note: NOTE }, stored)).credential.notes).toBe(NOTE);
    });

    it('refuses a note with the stored password when that password stays valid', async () => {
        const stored = { notes: OLD, encryptedPassword: 'enc(Rahasia#Lama)' };
        const keep: Partial<FulfillDto> = { ...accessOf(EFormType.VPN), password: undefined, passwordKept: true };
        await expect(give(context(EFormType.VPN), { ...keep, note: 'masih pakai Rahasia#Lama' }, stored)).rejects.toThrow('Catatan tidak boleh memuat password');
        await expect(give(context(EFormType.VPN, { fulfillmentNotes: 'pakai Rahasia#Lama' }), keep, stored)).rejects.toThrow('Tulis catatan baru');
        await expect(give(context(EFormType.EMAIL), { mode: 'NO_CREDENTIALS', note: 'masih pakai Rahasia#Lama' }, stored)).rejects.toThrow('Catatan tidak boleh memuat password');
        await expect(give(context(EFormType.VPN), { ...keep, note: NOTE }, stored)).resolves.toMatchObject({ formData: { fulfillmentNotes: NOTE } });
        // The old password no longer counts once a new one is given.
        await expect(give(context(EFormType.VPN), { ...accessOf(EFormType.VPN), note: 'jangan pakai Rahasia#Lama' }, stored)).resolves.toBeDefined();
    });

    it('a stored password that cannot be decrypted can still be kept, as it was stored', async () => {
        const stored = { notes: OLD, encryptedPassword: 'rusak', passwordIv: 'iv-lama', passwordAuthTag: 'tag-lama' };
        const keep: Partial<FulfillDto> = { ...accessOf(EFormType.VPN), password: undefined, passwordKept: true };
        const given = await give(context(EFormType.VPN), { ...keep, note: NOTE }, stored);
        expect(given.credential).toMatchObject({ encryptedPassword: 'rusak', passwordIv: 'iv-lama', passwordAuthTag: 'tag-lama', notes: NOTE });
        await expect(give(context(EFormType.VPN, { fulfillmentNotes: OLD }), keep, stored)).resolves.toMatchObject({ formData: { fulfillmentNotes: OLD } });
    });

    it('refuses the password in a new note, and in an earlier note that would stay on the card', async () => {
        await expect(give(context(EFormType.VPN), { ...accessOf(EFormType.VPN), note: 'password: S3cret!x' })).rejects.toThrow('kartu Akses');
        const old = () => context(EFormType.VPN, { fulfillmentNotes: 'pakai S3cret!x ya' });
        await expect(give(old(), accessOf(EFormType.VPN))).rejects.toThrow('Tulis catatan baru tanpa password');
        await expect(give(old(), { ...accessOf(EFormType.VPN), note: NOTE })).resolves.toMatchObject({ formData: { fulfillmentNotes: NOTE } });
    });
});
