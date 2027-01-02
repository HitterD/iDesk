import { BadRequestException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { EFormType } from '../../eform-request/entities/eform-request.entity';
import { TicketPriority, TicketType } from '../../ticketing/entities/ticket.entity';
import { TicketMessage } from '../../ticketing/entities/ticket-message.entity';
import { UserRole } from '../../users/enums/user-role.enum';
import { CreateEformTicketDto } from '../dto/create-eform-ticket.dto';
import { CreateHardwareTicketDto } from '../dto/create-hardware-ticket.dto';
import { RequestDocumentRevision } from '../entities/request-document-revision.entity';
import { RequestFlow } from '../entities/request-flow.entity';
import { RequestFlowService } from './request-flow.service';

const SIGNATURE = 'data:image/png;base64,iVBORw0KGgo=';
const MANAGER_ID = '6f0c1a8e-2b3d-4c5e-8f90-1a2b3c4d5e6f';
const KADIV_ID = '8b2e3ca0-4d5f-4e60-ab12-3c4d5e6f7081';
const GM_ID = '7a1d2b9f-3c4e-4d5f-9a01-2b3c4d5e6f70';
const PEOPLE: Record<string, object> = {
    [MANAGER_ID]: { id: MANAGER_ID, fullName: 'Budi Santoso', jobTitle: 'Kepala QC', siteId: 'site-1' },
    [KADIV_ID]: { id: KADIV_ID, fullName: 'Raka Putra', jobTitle: 'Kepala Divisi Operasional', siteId: 'site-2' },
    [GM_ID]: { id: GM_ID, fullName: 'Sari Dewi', jobTitle: 'GM Operasional', siteId: 'site-1' },
    'u-1': { id: 'u-1', fullName: 'Leony Rustandy', siteId: 'site-1' },
};
const CATALOG_ID = '0b6d3c4e-1111-4222-8333-444455556666';
const actor = { userId: 'u-1', username: 'leony', role: UserRole.USER, fullName: 'Leony Rustandy', siteId: 'site-1' };

const hardwareBody = (): CreateHardwareTicketDto => ({
    title: 'Laptop untuk staf baru',
    justification: 'Dua staf QC baru mulai bulan depan',
    division: 'QC',
    recipients: ['Andi', 'Budi'],
    managerId: MANAGER_ID,
    items: [
        { catalogId: CATALOG_ID, quantity: 2, note: 'RAM 16GB', fields: { os: 'Windows 11' }, recipientName: 'Andi' },
        { manualName: 'Docking USB-C', quantity: 1 },
    ],
    signatureData: SIGNATURE,
});

const eformBody = (over: Partial<CreateEformTicketDto> = {}): CreateEformTicketDto => ({
    formType: EFormType.VPN,
    // `signedEndDate` is iDesk's own: a requester cannot send it along.
    formData: { alasan: 'Kerja remote saat dinas', kebutuhanAkses: 'Remote PC Kantor', signedEndDate: '2099-01-01' },
    termsAccepted: true,
    signatureData: SIGNATURE,
    startDate: '2026-12-01',
    endDate: '2027-02-28',
    manager: { userId: MANAGER_ID },
    gm: { userId: GM_ID },
    ...over,
} as CreateEformTicketDto);

function setup() {
    const saved: Record<string, any[]> = { flows: [], revisions: [], messages: [] };
    const manager = {
        create: jest.fn((_entity: unknown, value: any) => ({ ...value })),
        save: jest.fn(async (entity: unknown, value: any) => {
            if (entity === RequestFlow) { const row = { id: 'flow-1', ...value }; saved.flows.push(row); return row; }
            if (entity === RequestDocumentRevision) { saved.revisions.push(value); return value; }
            if (entity === TicketMessage) { saved.messages.push(value); return value; }
            return value;
        }),
    };
    const ticket = { id: 't-1', ticketNumber: '221126-QC-0035' };
    const requester = { id: 'u-1', fullName: 'Leony Rustandy' };
    const ticketCreate = {
        createTicketWithin: jest.fn(async (_userId: string, _dto: unknown, fill: any) => {
            await fill(manager, ticket, requester);
            return ticket;
        }),
    };
    const hardware = {
        createDraftWith: jest.fn(async () => ({ id: 'hr-1', requestNumber: 'HR-2026-0042' })),
        submitWith: jest.fn(async () => ({ id: 'hr-1', status: 'SUBMITTED' })),
    };
    const eform = { createForTicket: jest.fn(async () => ({ id: 'ef-1', documentNumber: 'F/ICT/04/0120' })) };
    const userRepo = { exists: jest.fn(async () => true), findOne: jest.fn(async ({ where }: any) => PEOPLE[where.id] ?? null) };
    const service = new RequestFlowService(ticketCreate as any, hardware as any, eform as any, userRepo as any);
    return { service, manager, ticketCreate, hardware, eform, userRepo, saved };
}

const dtoErrors = async (cls: any, body: object) =>
    (await validate(plainToInstance(cls, body) as object, { whitelist: true, forbidNonWhitelisted: true }))
        .flatMap(function flat(e: any): string[] {
            return [e.property, ...(e.children ?? []).flatMap(flat)];
        });

describe('RequestFlowService.createHardware', () => {
    it('creates an IT ticket and a submitted hardware request linked to it', async () => {
        const { service, ticketCreate, hardware, manager, saved } = setup();

        await expect(service.createHardware(actor, hardwareBody())).resolves.toEqual({ ticketId: 't-1', ticketNumber: '221126-QC-0035' });

        expect(ticketCreate.createTicketWithin).toHaveBeenCalledWith('u-1', {
            title: 'Laptop untuk staf baru',
            description: 'Dua staf QC baru mulai bulan depan',
            priority: TicketPriority.MEDIUM,
            ticketType: TicketType.HARDWARE_REQUEST,
        }, expect.any(Function));
        expect(hardware.createDraftWith).toHaveBeenCalledWith(manager, 'u-1', 'site-1', UserRole.USER, {
            recipientName: 'Andi, Budi',
            division: 'QC',
            justification: 'Dua staf QC baru mulai bulan depan',
            items: [
                { catalogId: CATALOG_ID, manualName: undefined, quantity: 2, notes: 'RAM 16GB', recipientName: 'Andi', customFields: { os: 'Windows 11', recipientName: 'Andi' } },
                { catalogId: undefined, manualName: 'Docking USB-C', quantity: 1, notes: undefined, customFields: {} },
            ],
        }, { sourceTicketId: 't-1', requesterSignature: SIGNATURE });
        expect(hardware.submitWith).toHaveBeenCalledWith(manager, 'u-1', 'hr-1', { allowDirectInstallation: false });
        expect(saved.flows).toEqual([expect.objectContaining({
            ticketId: 't-1', kind: 'HARDWARE', hardwareRequestId: 'hr-1', eformRequestId: null, route: null, managerId: MANAGER_ID,
        })]);
    });

    it('stores revision v1 GEN signed by the requester', async () => {
        const { service, saved } = setup();
        await service.createHardware(actor, hardwareBody());
        expect(saved.revisions).toEqual([{
            flowId: 'flow-1', version: 1, kind: 'GEN', label: 'Dibuat dari pengajuan · TTD pemohon', actorId: 'u-1',
        }]);
    });

    it('writes the first system message on the ticket', async () => {
        const { service, saved } = setup();
        await service.createHardware(actor, hardwareBody());
        expect(saved.messages).toEqual([expect.objectContaining({
            ticketId: 't-1',
            senderId: 'u-1',
            isSystemMessage: true,
            content: 'System: Leony Rustandy membuat Hardware Request',
            systemEvent: { v: 1, actor: { id: 'u-1', name: 'Leony Rustandy' }, changes: [], signatureSource: 'draw' },
        })]);
    });

    it('keeps the justification as given, without a request type prefix', async () => {
        const { service, hardware } = setup();
        await service.createHardware(actor, { ...hardwareBody(), justification: '[PENJADWALAN PEMASANGAN] pasang sekarang' });
        expect((hardware.createDraftWith.mock.calls[0] as any[])[4].justification).toBe('[PENJADWALAN PEMASANGAN] pasang sekarang');
        expect(hardware.submitWith).toHaveBeenCalledWith(expect.anything(), 'u-1', 'hr-1', { allowDirectInstallation: false });
    });

    it('refuses a proposed manager who is not an active user, before creating anything', async () => {
        const { service, userRepo, ticketCreate } = setup();
        userRepo.exists.mockResolvedValue(false);
        await expect(service.createHardware(actor, hardwareBody())).rejects.toThrow('Atasan yang dipilih tidak ditemukan atau tidak aktif');
        expect(ticketCreate.createTicketWithin).not.toHaveBeenCalled();
    });

    it('refuses the requester as their own manager', async () => {
        const { service } = setup();
        await expect(service.createHardware({ ...actor, userId: MANAGER_ID }, hardwareBody())).rejects.toBeInstanceOf(BadRequestException);
    });
});

describe('CreateHardwareTicketDto', () => {
    it('accepts the unified form body', async () => {
        expect(await dtoErrors(CreateHardwareTicketDto, hardwareBody())).toEqual([]);
    });

    it('accepts a manual item without catalog', async () => {
        expect(await dtoErrors(CreateHardwareTicketDto, { ...hardwareBody(), items: [{ manualName: 'Kabel HDMI 5m', quantity: 1 }] })).toEqual([]);
    });

    it('rejects quantity 51', async () => {
        expect(await dtoErrors(CreateHardwareTicketDto, { ...hardwareBody(), items: [{ catalogId: CATALOG_ID, quantity: 51 }] }))
            .toContain('quantity');
    });

    it('rejects an item with neither catalog nor manual name', async () => {
        expect(await dtoErrors(CreateHardwareTicketDto, { ...hardwareBody(), items: [{ quantity: 1 }] })).not.toEqual([]);
    });

    it('rejects an item with both catalog and manual name', async () => {
        expect(await dtoErrors(CreateHardwareTicketDto, { ...hardwareBody(), items: [{ catalogId: CATALOG_ID, manualName: 'Laptop', quantity: 1 }] }))
            .not.toEqual([]);
    });

    it('rejects no recipients', async () => {
        expect(await dtoErrors(CreateHardwareTicketDto, { ...hardwareBody(), recipients: [] })).toContain('recipients');
    });

    it.each([
        ['not a png data URL', 'data:image/jpeg;base64,AAAA'],
        ['larger than 300 KB', `data:image/png;base64,${'A'.repeat(300 * 1024)}`],
    ])('rejects a signature %s', async (_case, signatureData) => {
        expect(await dtoErrors(CreateHardwareTicketDto, { ...hardwareBody(), signatureData })).toContain('signatureData');
    });
});

describe('RequestFlowService.createEform', () => {
    it('defaults non-NAS requests to simple paper-upload flow with both signers and sets E-Form/<jenis> category', async () => {
        const { service, ticketCreate, eform, saved } = setup();

        await expect(service.createEform(actor, eformBody({ signatureData: undefined })))
            .resolves.toEqual({ ticketId: 't-1', ticketNumber: '221126-QC-0035' });

        expect(ticketCreate.createTicketWithin).toHaveBeenCalledWith('u-1', {
            title: 'Akses VPN',
            description: 'Kerja remote saat dinas',
            category: 'E-Form/VPN',
            priority: TicketPriority.MEDIUM,
            ticketType: TicketType.EFORM_REQUEST,
        }, expect.any(Function));
        const [mgr, userId, name, dto, ticketId] = eform.createForTicket.mock.calls[0] as any[];
        expect([mgr, userId, name, ticketId]).toEqual([expect.anything(), 'u-1', 'Leony Rustandy', 't-1']);
        expect(dto.approvalMode).toBe('PAPER_UPLOAD');
        expect(dto.managerId).toBe(MANAGER_ID);
        expect(dto.manager).toBeUndefined();
        expect((eform.createForTicket.mock.calls[0] as any[])[5]).toBe(GM_ID);
        expect(dto.signatureData).toBeUndefined();
        expect(dto.formData).toEqual({
            alasan: 'Kerja remote saat dinas', kebutuhanAkses: 'Remote PC Kantor', dariTanggal: '2026-12-01', sampaiTanggal: '2027-02-28',
        });
        expect(saved.flows).toEqual([expect.objectContaining({
            kind: 'EFORM', eformRequestId: 'ef-1', hardwareRequestId: null, route: 'MANAGER_GM', managerId: MANAGER_ID, kadivId: null, gmId: GM_ID,
            signerRuleVersion: 'VPN_2027',
            managerName: 'Budi Santoso', managerJobTitle: 'Kepala QC', kadivName: null, kadivJobTitle: null, gmName: 'Sari Dewi', gmJobTitle: 'GM Operasional',
        })]);
        expect(saved.revisions).toEqual([expect.objectContaining({
            version: 1, kind: 'GEN', label: 'Dibuat dari pengajuan · menunggu form ber-TTD',
        })]);
        expect(saved.messages).toEqual([expect.objectContaining({
            content: 'System: Leony Rustandy membuat E-Form Request',
            systemEvent: expect.objectContaining({
                eformRequest: expect.objectContaining({ id: 'ef-1', formType: EFormType.VPN, phase: 'SUBMITTED' }),
            }),
        })]);
    });

    it('uses legacy IN_APP approval flow when useAppApproval is true on non-VPN, and forces VPN_2027 PAPER_UPLOAD on VPN', async () => {
        const nonVpn = setup();
        await nonVpn.service.createEform(actor, eformBody({ formType: EFormType.WEBSITE, endDate: undefined, useAppApproval: true }));
        const nonVpnDto = (nonVpn.eform.createForTicket.mock.calls[0] as any[])[3];
        expect(nonVpnDto.approvalMode).toBe('IN_APP');
        expect(nonVpnDto.managerId).toBe(MANAGER_ID);
        expect(nonVpnDto.signatureData).toBe(SIGNATURE);
        expect(nonVpn.saved.flows[0]).toEqual(expect.objectContaining({ signerRuleVersion: null, route: 'MANAGER_GM', managerId: MANAGER_ID, gmId: GM_ID }));
        expect(nonVpn.saved.revisions[0].label).toBe('Dibuat dari pengajuan · TTD pemohon');

        const vpn = setup();
        await vpn.service.createEform(actor, eformBody({ useAppApproval: true, managerId: MANAGER_ID } as never));
        const vpnDto = (vpn.eform.createForTicket.mock.calls[0] as any[])[3];
        expect(vpnDto.approvalMode).toBe('PAPER_UPLOAD');
        expect(vpn.saved.flows[0]).toEqual(expect.objectContaining({ signerRuleVersion: 'VPN_2027', route: 'MANAGER_GM', managerId: MANAGER_ID, gmId: GM_ID }));
    });

    it('accepts VPN_2027 with Kadiv+GM only and keeps non-VPN requests on legacy signerRuleVersion=null', async () => {
        const vpn = setup();
        await vpn.service.createEform(actor, eformBody({ manager: undefined, kadiv: { userId: KADIV_ID }, signatureData: undefined }));
        expect(vpn.saved.flows[0]).toMatchObject({
            signerRuleVersion: 'VPN_2027', route: 'MANAGER_GM', managerId: null, kadivId: KADIV_ID, kadivName: 'Raka Putra', gmId: GM_ID,
        });
        expect((vpn.eform.createForTicket.mock.calls[0] as any[])[3]).toMatchObject({ approvalMode: 'PAPER_UPLOAD', withoutSignedForm: false });

        const web = setup();
        await web.service.createEform(actor, eformBody({ formType: EFormType.WEBSITE, endDate: undefined, signatureData: undefined }));
        expect(web.saved.flows[0]).toMatchObject({ signerRuleVersion: null, kadivId: null });
        await expect(setup().service.createEform(actor, eformBody({ formType: EFormType.SYNOLOGY_NAS, endDate: undefined, kadiv: { userId: KADIV_ID } })))
            .rejects.toThrow(/Kolom Kadiv hanya berlaku untuk E-Form VPN 2027/i);
    });

    it('keeps SYNOLOGY_NAS on legacy IN_APP flow by default', async () => {
        const { service, ticketCreate, eform, saved } = setup();

        await service.createEform(actor, eformBody({ formType: EFormType.SYNOLOGY_NAS, endDate: undefined, managerId: MANAGER_ID }));

        expect((ticketCreate.createTicketWithin.mock.calls[0] as any[])[1].category).toBe('E-Form/Synology NAS');
        const dto = (eform.createForTicket.mock.calls[0] as any[])[3];
        expect(dto.approvalMode).toBe('IN_APP');
        expect(saved.flows[0]).toEqual(expect.objectContaining({ managerId: MANAGER_ID, route: 'NONE', gmId: null }));
    });

    it('saves the job title the requester typed for a listed signer, so the numbered PDF prints it', async () => {
        const { service, saved } = setup();
        await service.createEform(actor, eformBody({ manager: { userId: MANAGER_ID, jobTitle: 'Section Head QC' }, gm: { userId: GM_ID, jobTitle: 'GM Plant Sepanjang' } }));
        expect(saved.flows[0]).toEqual(expect.objectContaining({
            managerId: MANAGER_ID, managerName: 'Budi Santoso', managerJobTitle: 'Section Head QC', gmId: GM_ID, gmName: 'Sari Dewi', gmJobTitle: 'GM Plant Sepanjang',
        }));
    });

    it('saves a signer typed by hand (no account) with name and job title, on both slots', async () => {
        const { service, eform, saved } = setup();
        await service.createEform(actor, eformBody({ formType: EFormType.EMAIL, endDate: undefined, manager: { name: 'Pak Hendra', jobTitle: 'Direktur' }, gm: { userId: GM_ID } }));
        expect(saved.flows[0]).toEqual(expect.objectContaining({ route: 'MANAGER_GM', managerId: null, managerName: 'Pak Hendra', managerJobTitle: 'Direktur', gmId: GM_ID }));
        expect((eform.createForTicket.mock.calls[0] as any[])[3].managerId).toBeUndefined();
    });

    it.each([
        ['without signers', { manager: undefined, gm: undefined }],
        ['with only slot 1', { gm: undefined }],
        ['naming the requester', { manager: { userId: 'u-1' } }],
        ['naming the same person twice', { gm: { userId: MANAGER_ID } }],
    ])('rejects a non-NAS request %s before creating anything', async (_label, over) => {
        const { service, ticketCreate } = setup();
        await expect(service.createEform(actor, eformBody(over as never))).rejects.toBeInstanceOf(BadRequestException);
        expect(ticketCreate.createTicketWithin).not.toHaveBeenCalled();
    });

    describe('signers follow the requester level', () => {
        const as = async (profile: object, over: object) => {
            const w = setup();
            w.userRepo.findOne.mockImplementation(async ({ where }: any) => (where.id === 'u-1' ? { ...PEOPLE['u-1'], ...profile } : PEOPLE[where.id] ?? null));
            const result = await w.service.createEform(actor, eformBody({ signatureData: undefined, ...over })).then(() => null, (err: Error) => err);
            return { ...w, result };
        };
        const NIK_GM = { employeeId: '10001', jobTitle: 'GENERAL MANAGER' };
        const NONE = { manager: undefined, gm: undefined };

        it.each([
            ['staff', { employeeId: '1', jobTitle: 'Staff' }, NONE],
            ['assistant manager without Kadep or Kadiv', { employeeId: '1', jobTitle: 'Assistant Manager' }, { manager: undefined }],
            ['staff who types a GM title on the form', { employeeId: '1', jobTitle: 'Staff' }, { ...NONE, requesterJobTitle: 'General Manager' }],
            ['manager without GM', { employeeId: '1', jobTitle: 'Financial Manager' }, { gm: undefined }],
            ['kadep without GM', { employeeId: '1', jobTitle: 'Kepala Departemen Produksi' }, { gm: undefined }],
            ['kadiv without GM', { employeeId: '1', jobTitle: 'Division Head ICT' }, { gm: undefined }],
            ['manager without Atasan on another form', { employeeId: '1', jobTitle: 'Financial Manager' }, { formType: EFormType.WEBSITE, manager: undefined }],
            ['account without NIK that calls itself manager', { employeeId: '', jobTitle: 'Manager' }, { manager: undefined }],
            ['GM the admin set to both signers', { ...NIK_GM, eformSignerMode: 'STANDARD' }, NONE],
            ['account without NIK that calls itself GM in its profile', { employeeId: null, jobTitle: 'General Manager' }, NONE],
            ['deputy GM', { employeeId: '1', jobTitle: 'Deputy General Manager' }, NONE],
            ['excepted account without GM', { eformSignerMode: 'GM_ONLY' }, { gm: undefined }],
            ['excepted account on another form', { eformSignerMode: 'GM_ONLY' }, { formType: EFormType.WEBSITE, manager: undefined }],
            ['GM asking for the hidden app approval on non-VPN', NIK_GM, { ...NONE, formType: EFormType.WEBSITE, useAppApproval: true, signatureData: SIGNATURE }],
        ])('refuses a %s that leaves a required signer out', async (_who, profile, over) => {
            const { result, ticketCreate } = await as(profile, over);
            expect(result).toBeInstanceOf(BadRequestException);
            expect(ticketCreate.createTicketWithin).not.toHaveBeenCalled();
        });

        it.each([
            ['a manager', { employeeId: '1', jobTitle: 'FINANCIAL MANAGER' }],
            ['a Kadep', { employeeId: '1', jobTitle: 'Kepala Departemen Produksi' }],
            ['a Kadiv', { employeeId: '1', jobTitle: 'Kepala Divisi Operasional' }],
            ['an account set by the admin', { eformSignerMode: 'GM_ONLY' }],
        ])('%s files a VPN with the GM only', async (_who, profile) => {
            const { result, saved, eform } = await as(profile, { manager: undefined });
            expect(result).toBeNull();
            expect(saved.flows[0]).toMatchObject({ signerPolicy: 'GM_ONLY', signerRuleVersion: 'VPN_2027', route: 'MANAGER_GM', managerId: null, kadivId: null, managerName: null, gmId: GM_ID, gmName: 'Sari Dewi' });
            expect((eform.createForTicket.mock.calls[0] as any[])[3]).toMatchObject({ requiresGm: true, withoutSignedForm: false });
        });

        it.each([EFormType.VPN, EFormType.WEBSITE, EFormType.NETWORK, EFormType.FLASHDISK, EFormType.EMAIL])('a GM files %s without any signer', async (formType) => {
            const { result, saved, eform } = await as(NIK_GM, { ...NONE, formType });
            expect(result).toBeNull();
            expect(saved.flows[0]).toMatchObject({ signerPolicy: 'OPTIONAL', route: 'NONE', managerId: null, gmId: null, managerName: null, gmName: null });
            expect((eform.createForTicket.mock.calls[0] as any[])[3]).toMatchObject({ requiresGm: false, withoutSignedForm: true });
        });

        it('a GM who names one signer keeps the print, sign and upload way', async () => {
            const { saved, eform } = await as(NIK_GM, { gm: undefined });
            expect(saved.flows[0]).toMatchObject({ route: 'MANAGER', managerName: 'Budi Santoso', gmName: null });
            expect((eform.createForTicket.mock.calls[0] as any[])[3]).toMatchObject({ requiresGm: false, withoutSignedForm: false });
        });

        it('tells the form the same rule with additive VPN_2027 metadata', async () => {
            const { service, userRepo } = setup();
            userRepo.findOne.mockResolvedValue({ id: 'u-1', ...NIK_GM });
            await expect(service.signerPolicy(actor)).resolves.toEqual({
                policy: 'OPTIONAL',
                vpnRuleVersion: 'VPN_2027',
                vpnRequired: { manager: false, kadiv: false, gm: false, oneOfManagerOrKadiv: false },
                slotMapping: { manager: 'Kadep', kadiv: 'Kadiv', gm: 'GM' },
            });
        });

        it('a GM who names only Kadiv on VPN_2027 still uses print, sign and upload', async () => {
            const { saved, eform } = await as(NIK_GM, { manager: undefined, kadiv: { userId: KADIV_ID }, gm: undefined });
            expect(saved.flows[0]).toMatchObject({ signerRuleVersion: 'VPN_2027', route: 'MANAGER', kadivId: KADIV_ID, kadivName: 'Raka Putra', managerName: null, gmName: null });
            expect((eform.createForTicket.mock.calls[0] as any[])[3]).toMatchObject({ requiresGm: false, withoutSignedForm: false });
        });
    });

    it('rejects VPN longer than 366 days', async () => {
        const { service, ticketCreate } = setup();
        await expect(service.createEform(actor, eformBody({ startDate: '2026-12-01', endDate: '2027-12-03' })))
            .rejects.toThrow('Maksimal 12 bulan');
        expect(ticketCreate.createTicketWithin).not.toHaveBeenCalled();
    });

    it('accepts VPN for exactly 366 days', async () => {
        const { service } = setup();
        await expect(service.createEform(actor, eformBody({ startDate: '2026-12-01', endDate: '2027-12-02' }))).resolves.toBeDefined();
    });

    it.each([EFormType.VPN, EFormType.NETWORK, EFormType.FLASHDISK])('requires an end date for %s', async (formType) => {
        const { service } = setup();
        await expect(service.createEform(actor, eformBody({ formType, endDate: undefined }))).rejects.toThrow('Isi tanggal selesai');
    });

    it('allows EMAIL without endDate', async () => {
        const { service, eform } = setup();
        await service.createEform(actor, eformBody({ formType: EFormType.EMAIL, endDate: undefined }));
        expect((eform.createForTicket.mock.calls[0] as any[])[3].formData).toMatchObject({ dariTanggal: '2026-12-01', sampaiTanggal: '' });
    });

    it('allows a permanent Website access longer than 12 months', async () => {
        const { service } = setup();
        await expect(service.createEform(actor, eformBody({ formType: EFormType.WEBSITE, endDate: '2028-12-01' }))).resolves.toBeDefined();
    });

    it('rejects an end date before the start date', async () => {
        const { service } = setup();
        await expect(service.createEform(actor, eformBody({ formType: EFormType.EMAIL, endDate: '2026-11-30' })))
            .rejects.toThrow('Tanggal selesai sebelum mulai');
    });

    it('requires the terms to be accepted', async () => {
        const { service } = setup();
        await expect(service.createEform(actor, eformBody({ termsAccepted: false }))).rejects.toThrow('Setujui syarat penggunaan');
    });

    it('titles the ticket after the access kind', async () => {
        const { service, ticketCreate } = setup();
        await service.createEform(actor, eformBody({ formType: EFormType.SYNOLOGY_NAS, endDate: undefined }));
        expect((ticketCreate.createTicketWithin.mock.calls[0] as any[])[1].title).toBe('Akses Synology NAS');
    });
});

describe('CreateEformTicketDto', () => {
    it('accepts an e-form body with both signers picked', async () => {
        expect(await dtoErrors(CreateEformTicketDto, eformBody())).toEqual([]);
    });

    it('requires name and job title for a signer typed by hand', async () => {
        expect(await dtoErrors(CreateEformTicketDto, eformBody({ manager: { name: 'Pak Hendra' } }))).toEqual(expect.arrayContaining(['manager', 'jobTitle']));
    });

    it.each(['2026-13-01', '01-12-2026', '2026-02-30'])('rejects start date %s', async (startDate) => {
        expect(await dtoErrors(CreateEformTicketDto, eformBody({ startDate }))).toContain('startDate');
    });

    it('does not take a GM or a draft id: IT decides the route', async () => {
        expect(await dtoErrors(CreateEformTicketDto, { ...eformBody(), gmApproverId: MANAGER_ID })).toContain('gmApproverId');
        expect(await dtoErrors(CreateEformTicketDto, { ...eformBody(), draftId: MANAGER_ID })).toContain('draftId');
    });
});

describe('CreateEformTicketDto signature', () => {
    it('rejects a signature that is not a PNG data URL', async () => {
        expect(await dtoErrors(CreateEformTicketDto, eformBody({ signatureData: 'javascript:alert(1)' }))).toContain('signatureData');
    });

    it('rejects a signature over 300 KB', async () => {
        const huge = `data:image/png;base64,${'A'.repeat(300 * 1024)}`;
        expect(await dtoErrors(CreateEformTicketDto, eformBody({ signatureData: huge }))).toContain('signatureData');
    });

    it('accepts a PNG data URL', async () => {
        expect(await dtoErrors(CreateEformTicketDto, eformBody())).not.toContain('signatureData');
    });

    it('accepts useSavedSignature without signatureData and propagates source/saveForNext in openFlow', async () => {
        expect(await dtoErrors(CreateEformTicketDto, eformBody({ signatureData: undefined, useSavedSignature: true, signatureSource: 'saved' }))).toEqual([]);
        expect(await dtoErrors(CreateHardwareTicketDto, { ...hardwareBody(), signatureData: undefined, useSavedSignature: true, signatureSource: 'saved' })).toEqual([]);

        const { ticketCreate, hardware, eform, userRepo, saved } = setup();
        const userSignatures = {
            prepareSigningSnapshot: jest.fn(async () => ({ signatureData: SIGNATURE, source: 'saved' as const, shouldSaveForNext: false })),
            commitSavedSignatureIfRequested: jest.fn(async () => false),
        };
        const svc = new RequestFlowService(ticketCreate as any, hardware as any, eform as any, userRepo as any, userSignatures as any);
        await svc.createEform(actor, eformBody({ signatureData: undefined, useSavedSignature: true, signatureSource: 'saved' }));

        expect(eform.createForTicket).toHaveBeenCalledWith(expect.anything(), 'u-1', 'Leony Rustandy', expect.objectContaining({ signatureData: SIGNATURE }), 't-1', GM_ID);
        expect(saved.messages[0].systemEvent).toMatchObject({ signatureSource: 'saved' });
    });
});
