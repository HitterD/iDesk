import { EFormPdfService } from '../../eform-request/eform-pdf.service';
import { EFormRequest, EFormStatus, EFormType } from '../../eform-request/entities/eform-request.entity';
import { EFormSignedUpload } from '../../eform-request/entities/eform-signed-upload.entity';
import { DEFAULT_TIMEZONE, localDateKey } from '../../sla-config/business-hours.calc';
import { TicketStatus } from '../../ticketing/entities/ticket.entity';
import { UserRole } from '../../users/enums/user-role.enum';
import { RequestDocumentRevision } from '../entities/request-document-revision.entity';
import { readText } from '../pdf/signed-form.fixture';
import { RequestDetailsEditService } from './request-details-edit.service';
import { RequestDocumentRepairService } from './request-document-repair.service';
import { RequestDocumentService } from './request-document.service';
import { RequestFlowQueryService } from './request-flow-query.service';
import type { FlowContext } from './request-flow-reader';

const TID = '0b6d3c4e-1111-4222-8333-444455556677';
const UP_ID = 'a3bb189e-8bf9-4c40-9f0c-3b9e7b0c1d2e';
const ICT = { userId: 'it-1', role: UserRole.AGENT, siteId: 'site-1', fullName: 'RINA ICT' };
const dayFromNow = (days: number) => localDateKey(new Date(Date.now() + days * 86_400_000), DEFAULT_TIMEZONE);
const START = dayFromNow(-5);
const END = dayFromNow(180);

function legacyCtx(status: EFormStatus, approvalMode: 'PAPER_UPLOAD' | 'IN_APP' = 'PAPER_UPLOAD', extraFlow: object = {}): FlowContext {
    return {
        flow: {
            id: 'flow-legacy',
            ticketId: TID,
            kind: 'EFORM',
            route: 'MANAGER_GM',
            managerId: 'mgr-1',
            kadivId: null,
            gmId: 'gm-1',
            managerName: 'SITI LAMA',
            managerJobTitle: 'Manager Sales',
            kadivName: null,
            kadivJobTitle: null,
            gmName: 'ANDI LAMA',
            gmJobTitle: 'General Manager',
            signerPolicy: null,
            signerRuleVersion: null,
            hardwareSource: null,
            returnedReason: null,
            rescheduleCount: 0,
            documentVersion: 2,
            createdAt: new Date('2026-12-01T01:00:00Z'),
            updatedAt: new Date('2026-12-01T01:00:00Z'),
            ...extraFlow,
        } as never,
        ticket: { id: TID, ticketNumber: '011226-TST-0001', siteId: 'site-1', status: TicketStatus.IN_PROGRESS, createdAt: new Date('2026-12-01T01:00:00Z') } as never,
        kind: 'EFORM',
        requesterId: 'req-1',
        requesterName: 'BUDI LAMA',
        number: 'F/ICT/04/0001',
        hardware: null,
        eform: {
            id: 'ef-legacy',
            formType: EFormType.VPN,
            status,
            approvalMode,
            documentNumber: 'F/ICT/04/0001',
            requesterId: 'req-1',
            requesterName: 'BUDI LAMA',
            requesterDepartment: 'Sales',
            requesterJobTitle: 'Staff',
            requiresGm: true,
            gmApproverId: 'gm-1',
            currentApproverId: status === EFormStatus.PENDING_MANAGER ? 'mgr-1' : status === EFormStatus.PENDING_GM ? 'gm-1' : null,
            formData: { alasan: 'WFH', kebutuhanAkses: 'Remote PC Kantor', dariTanggal: START, sampaiTanggal: END, signedEndDate: END, fulfilledWithoutCredentials: false },
            signatures: [],
            approvals: [],
            createdAt: new Date('2026-12-01T01:00:00Z'),
            resolvedAt: status === EFormStatus.CONFIRMED ? new Date('2026-12-02T01:00:00Z') : null,
            updatedAt: new Date('2026-12-02T01:00:00Z'),
        } as never,
        signed: { manager: status === EFormStatus.PENDING_GM || status === EFormStatus.CONFIRMED, gm: status === EFormStatus.CONFIRMED },
        phase: status === EFormStatus.PENDING_MANAGER || status === EFormStatus.PENDING_GM ? 'approval' : 'other',
        step: status === EFormStatus.PENDING_MANAGER ? 'MANAGER' : status === EFormStatus.PENDING_GM ? 'GM' : null,
        approverId: status === EFormStatus.PENDING_MANAGER ? 'mgr-1' : status === EFormStatus.PENDING_GM ? 'gm-1' : null,
    };
}

const snapshotOn = (manager: unknown) => (work: (m: unknown) => unknown) => work(manager);

function pdfService(ctx: FlowContext) {
    const dataSource = { manager: { find: jest.fn(async () => []), findOne: jest.fn(async () => null), getRepository: () => ({ findOne: async () => ctx.eform }) } };
    return new RequestDocumentService(
        dataSource as never,
        { load: async () => ctx, snapshot: snapshotOn(dataSource.manager) } as never,
        new EFormPdfService(),
        { findOne: async () => ctx.eform } as never,
        {} as never,
        { log: jest.fn(), logAsync: jest.fn() } as never,
    );
}

async function pdfTextOf(buf: Buffer): Promise<string> {
    return (await readText(buf))[0].map((t) => t.str).join('|');
}

describe('Legacy VPN ticket (signerRuleVersion = NULL) stays 2-column & 2-TTD at every stage', () => {
    it.each([
        ['menunggu upload', EFormStatus.AWAITING_SIGNED_UPLOAD, 'PAPER_UPLOAD'],
        ['menunggu ICT', EFormStatus.PENDING_ICT, 'PAPER_UPLOAD'],
        ['IN_APP (PENDING_MANAGER)', EFormStatus.PENDING_MANAGER, 'IN_APP'],
        ['IN_APP (PENDING_GM)', EFormStatus.PENDING_GM, 'IN_APP'],
        ['CONFIRMED', EFormStatus.CONFIRMED, 'PAPER_UPLOAD'],
    ] as const)('%s: view exposes 2 legacy approvers and re-download renders 2-column PDF (Atasan | GM)', async (_stage, status, mode) => {
        const ctx = legacyCtx(status, mode);
        const manager = { find: jest.fn(async () => []), count: jest.fn(async () => 0) };
        const query = new RequestFlowQueryService(
            { manager } as never,
            { load: async () => ctx, snapshot: snapshotOn(manager) } as never,
        );
        const view = await query.view(ICT, TID);
        expect(view.signerRuleVersion ?? null).toBeNull();
        expect(view.approvals.map((a) => ({ role: a.role, label: a.label }))).toEqual([
            { role: 'MANAGER', label: 'Atasan' },
            { role: 'GM', label: 'GM' },
        ]);

        const { buffer } = await pdfService(ctx).renderPdf(ICT, TID);
        const text = await pdfTextOf(buffer);
        expect(text).toContain('Atasan');
        expect(text).toContain('GM');
        expect(text).not.toContain('Kadep');
        expect(text).not.toContain('Kadiv');
    });

    it('Ubah isian on legacy PENDING_ICT preserves NULL signerRuleVersion and 2-TTD rules', async () => {
        const ctx = legacyCtx(EFormStatus.PENDING_ICT, 'PAPER_UPLOAD');
        const manager = {
            update: jest.fn(async () => undefined),
            findOne: jest.fn(async () => ({ id: UP_ID, version: 1, status: 'PENDING_REVIEW' })),
        };
        const edit = new RequestDetailsEditService(
            { transaction: (cb: (m: unknown) => unknown) => cb(manager) } as never,
            { load: async () => ctx } as never,
            { advance: jest.fn(), tellWithin: jest.fn(async () => async () => undefined) } as never,
            { bump: jest.fn(async () => 3) } as never,
            { tellUser: jest.fn(), askApprover: jest.fn(), tellRequester: jest.fn() } as never,
            {} as never,
            { logAsync: jest.fn() } as never,
        );
        await expect(edit.editEform(ICT, TID, {
            startDate: START, endDate: dayFromNow(120),
            formData: { alasan: 'WFH baru', kebutuhanAkses: 'Remote PC Kantor' },
            reason: 'Periode berubah',
        } as never)).resolves.toMatchObject({ signedFormVoided: true });
        expect(manager.update).toHaveBeenCalledWith(EFormRequest, { id: 'ef-legacy' }, expect.objectContaining({ status: EFormStatus.AWAITING_SIGNED_UPLOAD }));
        expect(ctx.flow.signerRuleVersion).toBeNull();
    });

    it('Perbaiki dokumen on legacy CONFIRMED keeps 2-column PDF (Atasan | GM, never Kadep/Kadiv)', async () => {
        const ctx = legacyCtx(EFormStatus.CONFIRMED, 'PAPER_UPLOAD');
        let renderedPdf: Buffer | null = null;
        const manager = {
            findOne: jest.fn(async (entity: unknown) => (
                entity === EFormSignedUpload ? { id: UP_ID, version: 1, status: 'VALIDATED', signedEndDate: END, files: [] } : null
            )),
            find: jest.fn(async (entity: unknown) => (
                entity === RequestDocumentRevision
                    ? [{ version: 2, label: 'Form valid & akses diberikan — RINA', createdAt: new Date('2026-12-02T01:00:00Z') }]
                    : [{ id: UP_ID, version: 1, status: 'VALIDATED', signedEndDate: END, files: [] }]
            )),
            update: jest.fn(async () => undefined),
            delete: jest.fn(async () => undefined),
            save: jest.fn(async (_e: unknown, v: unknown) => v),
            create: jest.fn((_e: unknown, v: unknown) => v),
        };
        const finals = {
            build: jest.fn(async (fresh: FlowContext) => {
                renderedPdf = (await pdfService(fresh).renderPdf(ICT, TID)).buffer;
                return { form: 'TWO_PAGE' };
            }),
        };
        const repair = new RequestDocumentRepairService(
            { transaction: (cb: (m: unknown) => unknown) => cb(manager) } as never,
            { load: async () => ctx } as never,
            { encrypt: () => ({ ciphertext: 'c', iv: 'i', authTag: 't' }), decryptPassword: () => '' } as never,
            { keepCurrent: jest.fn(), bump: jest.fn(async (_f: string, _k: string, _l: string, _a: string, m: unknown, issue: (c: unknown, v: number, m: unknown) => unknown) => { await issue(ctx, 3, m); return 3; }) } as never,
            finals as never,
            { tellWithin: jest.fn(async () => async () => undefined) } as never,
            { tellRequester: jest.fn() } as never,
            { logAsync: jest.fn() } as never,
        );
        await expect(repair.repair(ICT, TID, {
            uploadId: UP_ID, server: '203.0.113.10', username: 'budi', password: 'NewPass#1',
            accessExpiresAt: END, signatureData: 'data:image/png;base64,AAAA', reason: 'Koreksi IP', replacesVersion: 2,
        } as never)).resolves.toEqual({ version: 3 });
        const text = await pdfTextOf(renderedPdf!);
        expect(text).toContain('Atasan');
        expect(text).toContain('GM');
        expect(text).not.toContain('Kadep');
        expect(text).not.toContain('Kadiv');
    });

    it('unduh ulang of an existing legacy final PDF works and stays 2-column', async () => {
        const ctx = legacyCtx(EFormStatus.CONFIRMED, 'PAPER_UPLOAD');
        const { buffer } = await pdfService(ctx).renderPdf(ICT, TID);
        const text = await pdfTextOf(buffer);
        expect(text).toContain('Atasan');
        expect(text).toContain('GM');
        expect(text).not.toContain('Kadep');
        expect(text).not.toContain('Kadiv');
    });
});
