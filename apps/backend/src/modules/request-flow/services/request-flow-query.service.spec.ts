import { ForbiddenException } from '@nestjs/common';
import { EFormCredential } from '../../eform-request/entities/eform-credential.entity';
import { EFormSignedUpload } from '../../eform-request/entities/eform-signed-upload.entity';
import { EFormStatus, EFormType } from '../../eform-request/entities/eform-request.entity';
import { HardwareAsset } from '../../hardware-request/domain/entities/hardware-asset.entity';
import { InstallationSchedule } from '../../hardware-request/domain/entities/installation-schedule.entity';
import { InstallStatus } from '../../hardware-request/domain/enums/install-status.enum';
import { RequestStatus } from '../../hardware-request/domain/enums/request-status.enum';
import { User } from '../../users/entities/user.entity';
import { UserRole } from '../../users/enums/user-role.enum';
import { RequestDocumentRevision } from '../entities/request-document-revision.entity';
import type { FlowContext } from './request-flow-reader';
import { RequestFlowQueryService } from './request-flow-query.service';

const TID = '0b6d3c4e-1111-4222-8333-444455556677';
const viewer = (userId: string, role = UserRole.USER, siteId: string | null = 'site-1') => ({ userId, role, siteId });
const SIGNATURE = 'data:image/png;base64,SECRET';

function context(kind: 'HARDWARE' | 'EFORM', over: Partial<FlowContext> = {}, flow: object = {}): FlowContext {
    return {
        flow: { id: 'flow-1', ticketId: TID, kind, route: 'MANAGER', managerId: 'mgr-1', gmId: null, hardwareSource: 'NON_BUDGET',
            returnedReason: null, rescheduleCount: 1, documentVersion: 2, ...flow } as never,
        ticket: { id: TID, siteId: 'site-1' } as never,
        kind, requesterId: 'req-1', requesterName: 'Leony', number: 'HR-2026-0042',
        hardware: kind === 'HARDWARE' ? ({
            id: 'hr-1', requestNumber: 'HR-2026-0042', division: 'QC', recipientName: 'Leony, Budi', status: RequestStatus.UNDER_REVIEW,
            items: [{
                id: 'it-1', categorySnapshot: { name: 'Laptop', customFields: { recipientName: 'Budi' } }, quantity: 1, notes: 'i5',
                deliveryStatus: 'ARRIVED', procurementDecision: 'APPROVED', vendor: 'PT X', actualCost: '1000.00', invoiceNumber: 'INV1', invoiceDate: null,
            }],
        } as never) : null,
        eform: kind === 'EFORM' ? ({
            id: 'ef-1', formType: EFormType.VPN, status: EFormStatus.PENDING_MANAGER, documentNumber: 'F/ICT/04/0120', requiresGm: true,
            formData: { alasan: 'WFH', dariTanggal: '2026-11-23', sampaiTanggal: '2027-01-01' }, requestedWebsites: 'a.com', networkPurpose: null,
        } as never) : null,
        signed: { manager: false, gm: false }, phase: 'approval', step: 'MANAGER', approverId: 'mgr-1',
        ...over,
    };
}

function setup(ctx: FlowContext, rows: { schedules?: unknown[]; credentials?: number; uploads?: unknown[] } = {}) {
    const find = jest.fn(async (entity: unknown) => {
        if (entity === RequestDocumentRevision) return [{ version: 1, kind: 'GEN', label: 'Dibuat', actorId: 'req-1', createdAt: new Date('2026-11-22T01:00:00Z') }];
        if (entity === User) return [{ id: 'req-1', fullName: 'Leony' }, { id: 'tech-1', fullName: 'Teknisi A' }, { id: 'mgr-1', fullName: 'Pak Mgr', jobTitle: 'Kepala Akun' }, { id: 'gm-1', fullName: 'Bu GM', jobTitle: 'GM Akun' }];
        if (entity === EFormSignedUpload) return rows.uploads ?? [];
        if (entity === InstallationSchedule) return rows.schedules ?? [];
        if (entity === HardwareAsset) return [{ barcode: 'AST-1', itemId: 'it-1', signature: SIGNATURE }];
        return [];
    });
    const count = jest.fn(async (entity: unknown) => (entity === EFormCredential ? rows.credentials ?? 0 : 0));
    const dataSource = { manager: { find, count } };
    const reader = { load: jest.fn(async () => ctx), snapshot: (work: (m: unknown) => unknown) => work(dataSource.manager) };
    return { service: new RequestFlowQueryService(dataSource as never, reader as never), reader };
}

describe('RequestFlowQueryService.view', () => {
    describe('a given e-form access', () => {
        const DEADLINE = new Date('2026-12-24T08:30:00Z');
        const at = (status: EFormStatus, ticket: object, formData: object = {}) => {
            const base = context('EFORM');
            return context('EFORM', { ticket: { id: TID, siteId: 'site-1', ...ticket } as never, eform: { ...base.eform!, status, formData } as never });
        };

        it('says when a resolved ticket closes by itself', async () => {
            const view = await setup(at(EFormStatus.CONFIRMED, { status: 'RESOLVED', resolutionDeadlineAt: DEADLINE })).service.view(viewer('req-1'), TID);
            expect(view).toMatchObject({ phase: 'done', phaseLabel: 'Resolved', resolved: { autoCloseAt: DEADLINE.toISOString() } });
        });

        it('has no such window once the ticket is closed', async () => {
            const view = await setup(at(EFormStatus.CONFIRMED, { status: 'CLOSED', resolutionDeadlineAt: null })).service.view(viewer('req-1'), TID);
            expect(view).toMatchObject({ phase: 'done', phaseLabel: 'Selesai' });
            expect(view).not.toHaveProperty('resolved');
        });

        it('shows the reported issue until IT fixed it, also while a new form is awaited, and never as an answer of the form', async () => {
            const accessIssue = { note: 'Password salah', byName: 'Leony', at: '2026-12-23T08:38:00.000Z' };
            const open = await setup(at(EFormStatus.PENDING_ICT, { status: 'IN_PROGRESS' }, { accessIssue })).service.view(viewer('req-1'), TID);
            expect(open).toMatchObject({ phase: 'fulfill', accessIssue });
            expect(open.eform!.fields).not.toHaveProperty('accessIssue');
            const later = await setup(at(EFormStatus.AWAITING_SIGNED_UPLOAD, { status: 'IN_PROGRESS' }, { accessIssue })).service.view(viewer('req-1'), TID);
            expect(later).toMatchObject({ phase: 'upload', accessIssue });
            const ended = await setup(at(EFormStatus.CANCELLED, { status: 'CLOSED' }, { accessIssue })).service.view(viewer('req-1'), TID);
            expect(ended).not.toHaveProperty('accessIssue');
        });

        it('a hardware request that is resolved keeps its own wording', async () => {
            const base = context('HARDWARE');
            const ctx = context('HARDWARE', { ticket: { id: TID, siteId: 'site-1', status: 'RESOLVED', resolutionDeadlineAt: DEADLINE } as never, hardware: { ...base.hardware!, status: RequestStatus.COMPLETED } as never });
            const view = await setup(ctx).service.view(viewer('req-1'), TID);
            expect(view.phaseLabel).toBe('Selesai');
            expect(view).not.toHaveProperty('resolved');
        });
    });

    it('reads the recipient of a unit from its own column, and from the snapshot on older rows', async () => {
        const ctx = context('HARDWARE');
        const items = ctx.hardware!.items as unknown as Record<string, unknown>[];
        items.push({ ...items[0], id: 'it-2', recipientName: 'Citra', categorySnapshot: { name: 'Mouse', customFields: {} } });
        const { service } = setup(ctx);
        const view = await service.view(viewer('req-1'), TID);
        expect(view.hardware!.items.map((i) => i.recipient)).toEqual(['Budi', 'Citra']);
    });

    it('approvals carry the job title: the snapshot on the flow wins, the account title fills in for an older ticket', async () => {
        const snap = context('EFORM', { signed: { manager: false, gm: false } }, { route: 'MANAGER_GM', managerId: 'mgr-1', gmId: 'gm-1', managerJobTitle: 'Manager Snapshot', gmJobTitle: null });
        const view = await setup(snap).service.view(viewer('req-1'), TID);
        expect(view.approvals).toEqual([
            expect.objectContaining({ role: 'MANAGER', name: 'Pak Mgr', jobTitle: 'Manager Snapshot' }),
            expect.objectContaining({ role: 'GM', name: 'Bu GM', jobTitle: 'GM Akun' }),
        ]);
    });

    it('a signer typed by hand has a name from the flow and a null title when none was saved', async () => {
        const ctx = context('EFORM', {}, { route: 'MANAGER', managerId: null, managerName: 'Tanpa Akun', managerJobTitle: null });
        const view = await setup(ctx).service.view(viewer('req-1'), TID);
        expect(view.approvals).toEqual([expect.objectContaining({ name: 'Tanpa Akun', jobTitle: null })]);
    });

    it('exposes what the item editor needs to keep a line as it was: catalog id and the extra fields, without the recipient', async () => {
        const base = context('HARDWARE');
        const ctx = context('HARDWARE', { hardware: { ...base.hardware!, items: [{
            ...base.hardware!.items[0], catalogId: 'cat-1',
            categorySnapshot: { name: 'Lisensi', customFields: { software: 'Office', seats: 3, recipientName: 'Budi' } },
        }] } as never });
        const { service } = setup(ctx);
        const [item] = (await service.view(viewer('it-1', UserRole.AGENT), TID)).hardware!.items;
        expect(item).toMatchObject({ catalogId: 'cat-1', fields: { software: 'Office', seats: 3 } });
        expect(item.fields).not.toHaveProperty('recipientName');
    });

    it('a hand-written item has a null catalog id and no fields', async () => {
        const { service } = setup(context('HARDWARE'));
        const [item] = (await service.view(viewer('it-1', UserRole.AGENT), TID)).hardware!.items;
        expect(item).toMatchObject({ catalogId: null, fields: {} });
    });

    it('view marks the current approver, named "Atasan langsung" on hardware', async () => {
        const { service } = setup(context('HARDWARE'));
        await expect(service.view(viewer('mgr-1'), TID)).resolves.toMatchObject({ viewerRoleInFlow: 'APPROVER_CURRENT', phase: 'appr_mgr', phaseLabel: 'Menunggu Atasan langsung' });
    });

    it('a VPN e-form keeps "Menunggu Atasan"', async () => {
        const { service } = setup(context('EFORM'));
        await expect(service.view(viewer('mgr-1'), TID)).resolves.toMatchObject({ phase: 'appr_mgr', phaseLabel: 'Menunggu Atasan' });
    });

    it('marks a signed-off approver, the requester, IT and others', async () => {
        const ctx = context('HARDWARE', { signed: { manager: true, gm: false }, step: 'GM', approverId: 'gm-1' }, { route: 'MANAGER_GM', gmId: 'gm-1' });
        const { service } = setup(ctx);
        expect((await service.view(viewer('mgr-1'), TID)).viewerRoleInFlow).toBe('APPROVER');
        expect((await service.view(viewer('gm-1'), TID)).viewerRoleInFlow).toBe('APPROVER_CURRENT');
        expect((await service.view(viewer('req-1'), TID)).viewerRoleInFlow).toBe('REQUESTER');
        expect((await service.view(viewer('it-1', UserRole.AGENT), TID)).viewerRoleInFlow).toBe('ICT');
        expect((await service.view(viewer('boss', UserRole.MANAGER), TID)).viewerRoleInFlow).toBe('OBSERVER');
    });

    it('ICT outranks everything else', async () => {
        const { service } = setup(context('HARDWARE'));
        expect((await service.view(viewer('mgr-1', UserRole.ADMIN), TID)).viewerRoleInFlow).toBe('ICT');
    });

    it('refuses strangers and other-site IT', async () => {
        const { service } = setup(context('HARDWARE'));
        await expect(service.view(viewer('x'), TID)).rejects.toBeInstanceOf(ForbiddenException);
        await expect(service.view(viewer('it-9', UserRole.AGENT, 'site-2'), TID)).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('lets an approver from another site read', async () => {
        const { service } = setup(context('HARDWARE'));
        await expect(service.view(viewer('mgr-1', UserRole.USER, 'site-9'), TID)).resolves.toMatchObject({ kind: 'HARDWARE' });
    });

    it('lets cross-site IT who are designated manager, GM, or requester keep their flow role instead of 403', async () => {
        const ctx = context('HARDWARE', { signed: { manager: false, gm: false }, step: 'MANAGER', approverId: 'mgr-1' }, { route: 'MANAGER_GM', gmId: 'gm-1' });
        const { service } = setup(ctx);
        expect((await service.view(viewer('mgr-1', UserRole.AGENT, 'site-2'), TID)).viewerRoleInFlow).toBe('APPROVER_CURRENT');
        expect((await service.view(viewer('gm-1', UserRole.AGENT, 'site-2'), TID)).viewerRoleInFlow).toBe('APPROVER');
        expect((await service.view(viewer('req-1', UserRole.AGENT, 'site-2'), TID)).viewerRoleInFlow).toBe('REQUESTER');
    });

    it('projects hardware items, recipients, schedule slots and assets without any signature', async () => {
        const slots = [{ start: '2026-11-25T02:00:00.000Z', end: '2026-11-25T03:00:00.000Z' }, { start: '2026-11-26T02:00:00.000Z', end: '2026-11-26T03:00:00.000Z' }];
        const ctx = context('HARDWARE', { hardware: { ...context('HARDWARE').hardware!, status: RequestStatus.INSTALLATION } as never, phase: 'other', step: null, approverId: null });
        const { service } = setup(ctx, { schedules: [{
            id: 's-1', status: InstallStatus.CONFIRMED, proposedSlots: slots, scheduledStart: new Date(slots[1].start), scheduledEnd: new Date(slots[1].end),
            technicianId: 'tech-1', rescheduleCount: 2, note: 'Bawa kabel LAN', createdAt: new Date(),
        }] });

        const view = await service.view(viewer('req-1'), TID);

        expect(view.phase).toBe('install');
        expect(view.rescheduleCount).toBe(1);
        expect(view.documentVersion).toBe(2);
        expect(view.revisions).toEqual([{ version: 1, kind: 'GEN', label: 'Dibuat', actorName: 'Leony', createdAt: '2026-11-22T01:00:00.000Z' }]);
        expect(view.hardware).toMatchObject({
            requestNumber: 'HR-2026-0042', division: 'QC', recipients: ['Leony', 'Budi'],
            assets: [{ code: 'AST-1', itemId: 'it-1' }],
            schedule: { slots, chosen: 1, technicianName: 'Teknisi A', technicianId: 'tech-1', status: 'CONFIRMED', resched: 2, note: 'Bawa kabel LAN' },
        });
        // The dialogs call the hardware endpoints, which are keyed by the hardware request and the schedule.
        expect(view.hardware!.requestId).toBe('hr-1');
        expect(view.hardware!.schedule!.id).toBe('s-1');
        expect(view.hardware!.items[0]).toMatchObject({ id: 'it-1', name: 'Laptop', quantity: 1, deliveryStatus: 'ARRIVED', vendor: null, actualCost: null });
        expect(JSON.stringify(view)).not.toContain('SECRET');
    });

    it('after the requester reported an issue (request back in INSTALLATION, old schedule DONE) IT schedules again', async () => {
        const slots = [{ start: '2026-11-25T02:00:00.000Z', end: '2026-11-25T03:00:00.000Z' }];
        const ctx = context('HARDWARE', { hardware: { ...context('HARDWARE').hardware!, status: RequestStatus.INSTALLATION } as never });
        const { service } = setup(ctx, { schedules: [{
            id: 's-1', status: InstallStatus.DONE, proposedSlots: slots, scheduledStart: new Date(slots[0].start), scheduledEnd: new Date(slots[0].end),
            technicianId: 'tech-1', rescheduleCount: 0, createdAt: new Date(),
        }] });
        expect((await service.view(viewer('it-1', UserRole.AGENT), TID)).phase).toBe('schedule');
    });

    it('labels scheduling that waits for the requester', async () => {
        const ctx = context('HARDWARE', { hardware: { ...context('HARDWARE').hardware!, status: RequestStatus.INSTALLATION } as never });
        const { service } = setup(ctx, { schedules: [{
            id: 's-1', status: InstallStatus.PROPOSED, proposedSlots: [{ start: '2026-11-25T02:00:00.000Z', end: '2026-11-25T03:00:00.000Z' }],
            scheduledStart: null, scheduledEnd: null, technicianId: 'tech-1', rescheduleCount: 0, createdAt: new Date(),
        }] });
        await expect(service.view(viewer('req-1'), TID)).resolves.toMatchObject({ phase: 'schedule', phaseLabel: 'Menunggu pemohon pilih jadwal' });
    });

    it.each([InstallStatus.PROPOSED, InstallStatus.PROPOSED_AWAITING_USER, InstallStatus.RESCHEDULE_REQUESTED])(
        'has no chosen slot while %s, even though the row carries a placeholder start equal to the first slot',
        async (status) => {
            const slots = [{ start: '2026-11-25T02:00:00.000Z', end: '2026-11-25T03:00:00.000Z' }, { start: '2026-11-26T02:00:00.000Z', end: '2026-11-26T03:00:00.000Z' }];
            const ctx = context('HARDWARE', { hardware: { ...context('HARDWARE').hardware!, status: RequestStatus.INSTALLATION } as never });
            const { service } = setup(ctx, { schedules: [{
                id: 's-1', status, proposedSlots: slots, scheduledStart: new Date(slots[0].start), scheduledEnd: new Date(slots[0].end),
                technicianId: 'tech-1', rescheduleCount: 0, createdAt: new Date(),
            }] });
            const view = await service.view(viewer('req-1'), TID);
            expect(view.hardware!.schedule!.chosen).toBeNull();
        },
    );

    it('projects the e-form summary and whether credentials exist, never the credentials', async () => {
        const { service } = setup(context('EFORM', {}, { route: 'MANAGER_GM', gmId: 'gm-1' }), { credentials: 1 });
        const view = await service.view(viewer('req-1'), TID);
        expect(view.hardware).toBeUndefined();
        expect(view.eform).toEqual({
            formType: 'VPN', documentNumber: 'F/ICT/04/0120', startDate: '2026-11-23', endDate: '2027-01-01',
            approvalMode: 'IN_APP', needsSignedForm: false, canChangeSignedForm: false, canSubmitDraft: false, canRepairDocument: false, signedUploads: [],
            fields: { alasan: 'WFH', requestedWebsites: 'a.com' }, answers: { department: '', division: '', jobTitle: '', nasSelections: [], screenshots: [], selectedNasServers: [] }, hasCredentials: true, requiresGm: true,
        });
        expect(view.phase).toBe('appr_mgr');
    });

    describe('a discarded signed form may be someone else\'s', () => {
        const uploads = [
            { id: 'u2', version: 2, status: 'DISCARDED', uploadedById: 'it-9', createdAt: new Date(0), files: [{ id: 'f2', fileName: 'orang lain.pdf' }] },
            { id: 'u1', version: 1, status: 'VALIDATED', uploadedById: 'req-1', createdAt: new Date(0), files: [{ id: 'f1', fileName: 'form.pdf' }] },
        ];
        const seen = async (userId: string, role: UserRole, siteId = 'site-1') =>
            (await setup(context('EFORM', {}, { route: 'MANAGER_GM', gmId: 'gm-1' }), { uploads }).service.view({ userId, role, siteId }, TID)).eform!.signedUploads.map((u) => u.id);

        it.each([
            ['requester', 'req-1', UserRole.USER, 'site-1'], ['approver', 'mgr-1', UserRole.USER, 'site-1'], ['GM', 'gm-1', UserRole.MANAGER, 'site-1'],
            ['manager of the site', 'x', UserRole.MANAGER, 'site-1'], ['approver who is ICT of another site', 'mgr-1', UserRole.AGENT, 'site-2'],
        ])('%s is not told about it', async (_who, userId, role, siteId) => { expect(await seen(userId, role, siteId)).toEqual(['u1']); });

        it.each([UserRole.ADMIN, UserRole.AGENT_ADMIN, UserRole.AGENT_OPERATIONAL_SUPPORT, UserRole.AGENT])('%s of the site sees it', async (role) => {
            expect(await seen('it-1', role)).toEqual(['u2', 'u1']);
        });
    });

    it('reports a permanent e-form access as endDate null', async () => {
        const base = context('EFORM');
        const ctx = context('EFORM', { eform: { ...base.eform!, formData: { dariTanggal: '2026-11-23', sampaiTanggal: '' } } as never });
        const { service } = setup(ctx);
        expect((await service.view(viewer('req-1'), TID)).eform).toMatchObject({ endDate: null, hasCredentials: false });
    });

    it('shows vendor, cost and invoice to IT only', async () => {
        const costs = (v: { hardware?: { items: { vendor: string | null; actualCost: string | null; invoiceNumber: string | null }[] } }) => v.hardware!.items[0];
        const { service } = setup(context('HARDWARE'));
        expect(costs(await service.view(viewer('it-1', UserRole.AGENT), TID))).toMatchObject({ vendor: 'PT X', actualCost: '1000.00', invoiceNumber: 'INV1' });
        for (const who of [viewer('req-1'), viewer('mgr-1'), viewer('boss', UserRole.MANAGER)]) {
            expect(costs(await service.view(who, TID))).toMatchObject({ vendor: null, actualCost: null, invoiceNumber: null });
        }
    });

    it('falls back PENDING_GM without any GM approver to review so IT can assign a GM (#10)', async () => {
        const base = context('EFORM', {}, { route: 'MANAGER_GM', gmId: null });
        const broken = context('EFORM', {
            eform: { ...base.eform!, status: EFormStatus.PENDING_GM, requiresGm: true, gmApproverId: null, currentApproverId: null } as never,
            phase: 'review', step: null, approverId: null,
        }, { route: 'MANAGER_GM', gmId: null });
        expect((await setup(broken).service.view(viewer('it-1', UserRole.AGENT), TID)).phase).toBe('review');

        const withLegacyGm = context('EFORM', {
            eform: { ...base.eform!, status: EFormStatus.PENDING_GM, requiresGm: true, gmApproverId: 'gm-legacy', currentApproverId: 'gm-legacy' } as never,
            phase: 'approval', step: 'GM', approverId: 'gm-legacy',
        }, { route: 'MANAGER_GM', gmId: null });
        const gmView = await setup(withLegacyGm).service.view(viewer('gm-legacy', UserRole.MANAGER), TID);
        expect(gmView.phase).toBe('appr_gm');
        expect(gmView.viewerRoleInFlow).toBe('APPROVER_CURRENT');

        const inactiveGm = context('EFORM', {
            eform: { ...base.eform!, status: EFormStatus.PENDING_GM, requiresGm: true, gmApproverId: 'gm-dead', currentApproverId: 'gm-dead' } as never,
            phase: 'review', step: null, approverId: null,
        }, { route: 'MANAGER_GM', gmId: 'gm-dead' });
        const inactiveView = await setup(inactiveGm).service.view(viewer('it-1', UserRole.AGENT), TID);
        expect(inactiveView.phase).toBe('review');
        expect(inactiveView.gmId).toBeNull();

        const hwInactiveGm = context('HARDWARE', {
            hardware: { ...context('HARDWARE').hardware!, status: RequestStatus.UNDER_REVIEW } as never,
            signed: { manager: true, gm: false },
            phase: 'review', step: null, approverId: null,
        }, { route: 'MANAGER_GM', managerId: 'mgr-1', gmId: 'gm-dead' });
        const hwView = await setup(hwInactiveGm).service.view(viewer('it-1', UserRole.AGENT), TID);
        expect(hwView.phase).toBe('review');
        expect(hwView.gmId).toBeNull();
        expect(hwView.approvals).toEqual([expect.objectContaining({ role: 'MANAGER', signed: true })]);
    });

    it('marks installScheduleMissed when CONFIRMED schedule deadline is in the past and clears once IN_PROGRESS (#7)', async () => {
        const ctx = context('HARDWARE', { hardware: { ...context('HARDWARE').hardware!, status: RequestStatus.INSTALLATION } as never });
        const confirmed = setup(ctx, { schedules: [{
            id: 's-1', status: InstallStatus.CONFIRMED,
            proposedSlots: [{ start: '2026-11-25T02:00:00.000Z', end: '2026-11-25T03:00:00.000Z' }],
            scheduledStart: new Date('2026-11-25T02:00:00.000Z'), scheduledEnd: new Date('2026-11-25T03:00:00.000Z'),
            technicianId: 'tech-1', rescheduleCount: 0, createdAt: new Date(),
        }] });
        confirmed.service.now = () => new Date('2026-11-26T00:00:00.000Z');
        await expect(confirmed.service.view(viewer('it-1', UserRole.AGENT), TID)).resolves.toMatchObject({
            phase: 'install', installScheduleMissed: true,
        });

        confirmed.service.now = () => new Date('2026-11-25T02:30:00.000Z');
        expect((await confirmed.service.view(viewer('it-1', UserRole.AGENT), TID)).installScheduleMissed).toBeUndefined();
    });

    it('marks hardware.directHandover for IT_STOCK finished without a schedule (#5)', async () => {
        const ctx = context('HARDWARE', {
            hardware: { ...context('HARDWARE').hardware!, status: RequestStatus.AWAITING_USER_CONFIRMATION } as never,
        }, { hardwareSource: 'IT_STOCK' });
        const view = await setup(ctx, { schedules: [] }).service.view(viewer('it-1', UserRole.AGENT), TID);
        expect(view.phase).toBe('confirm');
        expect(view.hardware?.directHandover).toBe(true);
    });

    it('says whether a signed form is needed, and lists only the signers that were named', async () => {
        const base = context('EFORM');
        const view = async (flow: object) => setup(context('EFORM', {
            flow: { ...base.flow, managerId: null, gmId: null, managerName: null, gmName: null, ...flow } as never,
            eform: { ...base.eform!, approvalMode: 'PAPER_UPLOAD', status: EFormStatus.PENDING_ICT, gmApproverId: null, currentApproverId: null } as never,
        })).service.view(viewer('it-1', UserRole.AGENT), TID);
        const none = await view({ signerPolicy: 'OPTIONAL', route: 'NONE' });
        expect([none.phase, none.eform?.needsSignedForm, none.approvals]).toEqual(['fulfill', false, []]);
        const gm = await view({ signerPolicy: 'GM_ONLY', route: 'MANAGER_GM', gmName: 'Sari' });
        expect([gm.eform?.needsSignedForm, gm.approvals.map((a) => a.role)]).toEqual([true, ['GM']]);
        expect((await view({ signerPolicy: null, route: 'MANAGER_GM' })).eform?.needsSignedForm).toBe(true);
    });

    it('distinguishes E-Form administrative closure from ordinary rejection in phaseLabel and reason', async () => {
        const base = context('EFORM');
        const closedCtx = context('EFORM', {
            eform: {
                ...base.eform!,
                status: EFormStatus.CANCELLED,
                formData: { alasan: 'WFH', dariTanggal: '2026-11-23', administrativeClosureReason: 'Bukti TTD belum diterima' },
            } as never,
        });
        const closedView = await setup(closedCtx).service.view(viewer('it-1', UserRole.AGENT), TID);
        expect(closedView.phase).toBe('rejected');
        expect(closedView.phaseLabel).toBe('Ditutup tanpa pemberian akses');
        expect(closedView.administrativeClosureReason).toBe('Bukti TTD belum diterima');
        expect(closedView.eform?.fields).not.toHaveProperty('administrativeClosureReason');

        const rejectedCtx = context('EFORM', {
            eform: {
                ...base.eform!,
                status: EFormStatus.REJECTED,
                formData: { alasan: 'WFH', dariTanggal: '2026-11-23' },
            } as never,
        });
        const rejectedView = await setup(rejectedCtx).service.view(viewer('it-1', UserRole.AGENT), TID);
        expect(rejectedView.phase).toBe('rejected');
        expect(rejectedView.phaseLabel).toBe('Ditolak');
        expect(rejectedView.administrativeClosureReason).toBeUndefined();
    });

    describe('VPN_2027 Kadiv slot, rule marker, and access isolation', () => {
        const vpn2027Ctx = (overFlow: object = {}, overEform: object = {}) => {
            const base = context('EFORM');
            return context('EFORM', {
                phase: 'other', step: null, approverId: null,
                eform: {
                    ...base.eform!,
                    approvalMode: 'PAPER_UPLOAD',
                    status: EFormStatus.CONFIRMED,
                    formData: { alasan: 'WFH', dariTanggal: '2027-01-01', sampaiTanggal: '2027-12-31', fulfillmentNotes: 'Catatan rahasia ICT' },
                    ...overEform,
                } as never,
            }, {
                route: 'MANAGER_GM',
                signerRuleVersion: 'VPN_2027',
                signerPolicy: 'STANDARD',
                managerId: 'mgr-1', managerName: 'Wulan', managerJobTitle: 'Kadep Sales',
                kadivId: 'kadiv-1', kadivName: 'Raka Putra', kadivJobTitle: 'Kepala Divisi Operasional',
                gmId: 'gm-1', gmName: 'Bimo', gmJobTitle: 'General Manager',
                ...overFlow,
            });
        };
        const uploads = [
            { id: 'u2', version: 2, status: 'DISCARDED', uploadedById: 'it-9', createdAt: new Date(0), files: [{ id: 'f2', fileName: 'orang-lain.pdf' }] },
            { id: 'u1', version: 1, status: 'VALIDATED', uploadedById: 'req-1', createdAt: new Date(0), files: [{ id: 'f1', fileName: 'form.pdf' }] },
        ];

        it('exposes signerRuleVersion, kadivId, and Kadep/Kadiv/GM approvals; hides ictNote and DISCARDED uploads from kadivId including cross-site ICT', async () => {
            const kadivView = await setup(vpn2027Ctx(), { uploads }).service.view(viewer('kadiv-1', UserRole.USER, 'site-9'), TID);
            expect(kadivView.signerRuleVersion).toBe('VPN_2027');
            expect(kadivView.kadivId).toBe('kadiv-1');
            expect(kadivView.viewerRoleInFlow).toBe('APPROVER');
            expect(kadivView.approvals.map((a) => ({ role: a.role, label: a.label, name: a.name }))).toEqual([
                { role: 'MANAGER', label: 'Kadep', name: 'Pak Mgr' },
                { role: 'KADIV', label: 'Kadiv', name: 'Raka Putra' },
                { role: 'GM', label: 'GM', name: 'Bu GM' },
            ]);
            expect(kadivView.eform?.ictNote).toBeUndefined();
            expect(kadivView.eform?.signedUploads.map((u) => u.id)).toEqual(['u1']);

            const crossSiteIctKadiv = await setup(vpn2027Ctx(), { uploads }).service.view(viewer('kadiv-1', UserRole.AGENT, 'site-2'), TID);
            expect(crossSiteIctKadiv.viewerRoleInFlow).toBe('APPROVER');
            expect(crossSiteIctKadiv.eform?.ictNote).toBeUndefined();
            expect(crossSiteIctKadiv.eform?.signedUploads.map((u) => u.id)).toEqual(['u1']);

            const ictView = await setup(vpn2027Ctx(), { uploads }).service.view(viewer('it-1', UserRole.AGENT, 'site-1'), TID);
            expect(ictView.eform?.ictNote).toBe('Catatan rahasia ICT');
            expect(ictView.eform?.signedUploads.map((u) => u.id)).toEqual(['u2', 'u1']);
        });

        it('keeps GM_ONLY / OPTIONAL VPN_2027 needsSignedForm accurate when only Kadiv is named', async () => {
            const kadivOnly = vpn2027Ctx({ managerId: null, managerName: null, gmId: null, gmName: null, route: 'MANAGER', signerPolicy: 'OPTIONAL' });
            expect((await setup(kadivOnly).service.view(viewer('req-1'), TID)).eform?.needsSignedForm).toBe(true);
            const none = vpn2027Ctx({ managerId: null, managerName: null, kadivId: null, kadivName: null, gmId: null, gmName: null, route: 'NONE', signerPolicy: 'OPTIONAL' });
            expect((await setup(none).service.view(viewer('req-1'), TID)).eform?.needsSignedForm).toBe(false);
        });

        it('exposes signerPolicy on the flow view for VPN_2027 and legacy requests', async () => {
            expect((await setup(vpn2027Ctx({ signerPolicy: 'GM_ONLY' })).service.view(viewer('req-1'), TID)).signerPolicy).toBe('GM_ONLY');
            expect((await setup(vpn2027Ctx({ signerPolicy: 'OPTIONAL' })).service.view(viewer('req-1'), TID)).signerPolicy).toBe('OPTIONAL');
            expect((await setup(vpn2027Ctx({ signerPolicy: 'STANDARD' })).service.view(viewer('req-1'), TID)).signerPolicy).toBe('STANDARD');
            expect((await setup(context('EFORM')).service.view(viewer('req-1'), TID)).signerPolicy).toBeNull();
        });

        it('exposes createdBy, grants cross-site OPS creator scoped view/upload (no ictNote/DISCARDED/repair), and blocks others or demoted creators', async () => {
            const delegated = vpn2027Ctx({}, { status: EFormStatus.AWAITING_SIGNED_UPLOAD });
            Object.assign(delegated.ticket, { createdById: 'ops-creator' });
            const env = setup(delegated, {
                uploads: [
                    { id: 'u2', version: 2, status: 'DISCARDED', uploadedById: 'it-1', createdAt: new Date(0), files: [{ id: 'f2', fileName: 'discarded.pdf' }] },
                    { id: 'u1', version: 1, status: 'PENDING_REVIEW', uploadedById: 'ops-creator', createdAt: new Date(0), files: [{ id: 'f1', fileName: 'form.pdf' }] },
                ],
            });
            const reqView = await env.service.view(viewer('req-1', UserRole.USER, 'site-1'), TID);
            expect(reqView.createdBy).toEqual({ id: 'ops-creator', fullName: '' });
            expect(reqView.eform?.signedUploads.map((u) => u.id)).toEqual(['u1']);
            expect(reqView.eform?.signedUploads[0]).toMatchObject({ uploadedById: 'ops-creator', uploadedByName: '' });

            const creatorView = await env.service.view(viewer('ops-creator', UserRole.AGENT_OPERATIONAL_SUPPORT, 'site-2'), TID);
            expect(creatorView.viewerRoleInFlow).toBe('OBSERVER');
            expect(creatorView.canCancel).toBe(false);
            expect(creatorView.eform?.canChangeSignedForm).toBe(true);
            expect(creatorView.eform?.canRepairDocument).toBe(false);
            expect(creatorView.eform?.ictNote).toBeUndefined();
            expect(creatorView.eform?.signedUploads.map((u) => u.id)).toEqual(['u1']);

            // Another OPS in a different site (not createdById): still 403.
            await expect(env.service.view(viewer('ops-other', UserRole.AGENT_OPERATIONAL_SUPPORT, 'site-2'), TID))
                .rejects.toBeInstanceOf(ForbiddenException);

            // Creator whose role is no longer ADMIN / AGENT_OPERATIONAL_SUPPORT: revoked (403).
            for (const revokedRole of [UserRole.USER, UserRole.AGENT, UserRole.AGENT_ADMIN]) {
                await expect(env.service.view(viewer('ops-creator', revokedRole, 'site-2'), TID))
                    .rejects.toBeInstanceOf(ForbiddenException);
            }
        });

        it('exposes draft phase, createdBy, and cancel rules for delegated SYNOLOGY_NAS draft', async () => {
            const nasDraft = context('EFORM');
            Object.assign(nasDraft.ticket, { createdById: 'ops-creator' });
            Object.assign(nasDraft.eform!, { formType: EFormType.SYNOLOGY_NAS, status: EFormStatus.DRAFT, approvalMode: 'IN_APP', proposedById: 'ops-creator' });
            Object.assign(nasDraft.flow, { route: 'NONE', managerId: null, gmId: null });

            const reqView = await setup(nasDraft).service.view(viewer('req-1', UserRole.USER, 'site-1'), TID);
            expect(reqView.phase).toBe('draft');
            expect(reqView.phaseLabel).toBe('Menunggu TTD pemohon');
            expect(reqView.canCancel).toBe(true);
            expect(reqView.createdBy).toEqual({ id: 'ops-creator', fullName: '' });

            const creatorView = await setup(nasDraft).service.view(viewer('ops-creator', UserRole.AGENT_OPERATIONAL_SUPPORT, 'site-2'), TID);
            expect(creatorView.viewerRoleInFlow).toBe('OBSERVER');
            // Whoever prepared the draft may withdraw it, also from another site.
            expect(creatorView.canCancel).toBe(true);

            const ictView = await setup(nasDraft).service.view(viewer('it-1', UserRole.AGENT_OPERATIONAL_SUPPORT, 'site-1'), TID);
            expect(ictView.viewerRoleInFlow).toBe('ICT');
            expect(ictView.canCancel).toBe(true);
            expect(reqView.eform?.canSubmitDraft).toBe(true);
            expect(creatorView.eform?.canSubmitDraft).toBe(false);
            expect(ictView.eform?.canSubmitDraft).toBe(false);

            // A requester who is ICT of the same site has the ICT role in the flow, yet still has to sign their own draft.
            const ictRequester = await setup(nasDraft).service.view(viewer('req-1', UserRole.AGENT, 'site-1'), TID);
            expect(ictRequester.viewerRoleInFlow).toBe('ICT');
            expect(ictRequester.eform?.canSubmitDraft).toBe(true);
        });
    });
});
