import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { AuditAction } from '../../audit/entities/audit-log.entity';
import { EFormCredentialService } from '../../eform-request/eform-credential.service';
import { UserRole } from '../../users/enums/user-role.enum';
import { RequestDocumentRevision } from '../entities/request-document-revision.entity';
import { FINAL_PDF_DIR } from '../pdf/final-pdf-store';
import type { FinalCopies } from './final-document.service';
import { RequestDocumentService } from './request-document.service';

const FULL = Buffer.from('%PDF full Password: Fiktif#1');
const SHARED = Buffer.from('%PDF shared (disamarkan)');
const SOURCE = { kind: 'UPLOAD' as const, version: 1, uploadId: 'up-1', fileNames: ['a.pdf'], receivedAt: '2026-12-23T00:00:00.000Z' };

/** From the stored files to what each person gets, with the real encryption and disk. */
describe('RequestDocumentService: copies of a final document', () => {
    let dir: string;
    const before = process.env.UPLOAD_DIR;
    beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'idesk-final-')); process.env.UPLOAD_DIR = dir; });
    afterEach(() => {
        rmSync(dir, { recursive: true, force: true });
        if (before === undefined) delete process.env.UPLOAD_DIR; else process.env.UPLOAD_DIR = before;
    });

    async function issued(copies: Partial<FinalCopies> = {}, key = 'ab') {
        let row: Record<string, unknown> = {};
        const manager = {
            findOne: jest.fn(async (entity: unknown) => (entity === RequestDocumentRevision ? { version: 4 } : { id: 'flow-1', ticketId: 't-1' })),
            create: (_e: unknown, v: Record<string, unknown>) => v,
            save: async (_e: unknown, v: Record<string, unknown>) => { row = v; },
            update: jest.fn(),
        };
        const ctx = {
            flow: { id: 'flow-1', documentVersion: 5, managerId: 'mgr-1', gmId: 'gm-1' }, ticket: { id: 't-1', ticketNumber: '999999-TST-0001', siteId: 'site-1' },
            requesterId: 'req-1', requesterName: 'Budi Contoh', hardware: null, eform: { id: 'ef-1', formType: 'VPN', documentNumber: 'F/ICT/04/9999' },
        };
        const audit = { log: jest.fn(async () => undefined), logAsync: jest.fn() };
        const config = { key };
        const service = new RequestDocumentService(
            {} as never, { load: async () => ctx, snapshot: (work: (m: unknown) => unknown) => work({ findOne: async () => ({ id: 'r', ...row }) }) } as never, { generatePdf: jest.fn() } as never, {} as never,
            new EFormCredentialService({ get: () => config.key.repeat(32) } as never), audit as never,
        );
        const issue = jest.fn(async (): Promise<FinalCopies> => ({ full: FULL, shared: SHARED, form: 'OVERLAY', twoPageReason: null, source: SOURCE, correctionReason: null, ...copies }));
        await service.bump('flow-1', 'FIN', 'Akses diberikan', 'it-1', manager as never, issue);
        return { service, row, audit, issue, ctx, config, files: () => readdirSync(join(dir, FINAL_PDF_DIR)).map((name) => readFileSync(join(dir, FINAL_PDF_DIR, name))) };
    }

    it('stores the shared copy plain, the password copy encrypted, and where they came from', async () => {
        const { row, issue, ctx, files } = await issued({ correctionReason: 'IP salah' });
        expect(issue).toHaveBeenCalledWith(ctx, 5, expect.anything());
        expect(row).toMatchObject({ kind: 'FIN', version: 5, documentForm: 'OVERLAY', correctionReason: 'IP salah', signedFormSource: SOURCE });
        expect(row.fullPdfName).toMatch(/\.pdf\.enc$/);
        expect(files()).toHaveLength(2);
        expect(files().some((bytes) => bytes.includes('Fiktif'))).toBe(false);
    });

    it('a final from before copies were kept gets its PDF stored once, so it stays readable after a correction', async () => {
        const { service, ctx, files } = await issued({ full: null });
        const generatePdf = jest.fn(async () => Buffer.from('%PDF lama'));
        Object.assign(service, { eformPdf: { generatePdf } });
        const old = { id: 'r-5', version: 5, finalPdfName: null as string | null };
        const manager = {
            findOne: async (entity: unknown) => (entity === RequestDocumentRevision ? old : { id: 'ef-1' }),
            getRepository: () => ({ findOne: async () => ({ id: 'ef-1' }) }),
            update: jest.fn(async (_e: unknown, _w: unknown, change: { finalPdfName: string }) => { old.finalPdfName = change.finalPdfName; }),
        };
        await service.keepCurrent(ctx as never, manager as never);
        await service.keepCurrent(ctx as never, manager as never);
        expect(manager.update).toHaveBeenCalledTimes(1);
        expect(files().some((bytes) => bytes.includes('%PDF lama'))).toBe(true);
    });

    const cases: Array<[string, { userId: string; role: UserRole; siteId: string | null }, 'FULL' | 'MASKED']> = [
        ['requester', { userId: 'req-1', role: UserRole.USER, siteId: 'site-1' }, 'FULL'],
        ['ADMIN of another site', { userId: 'x', role: UserRole.ADMIN, siteId: 'site-2' }, 'FULL'],
        ['AGENT_ADMIN', { userId: 'x', role: UserRole.AGENT_ADMIN, siteId: 'site-1' }, 'FULL'],
        ['AGENT_OPERATIONAL_SUPPORT', { userId: 'x', role: UserRole.AGENT_OPERATIONAL_SUPPORT, siteId: 'site-1' }, 'FULL'],
        ['AGENT', { userId: 'x', role: UserRole.AGENT, siteId: 'site-1' }, 'FULL'],
        ['Atasan', { userId: 'mgr-1', role: UserRole.USER, siteId: 'site-1' }, 'MASKED'],
        ['GM', { userId: 'gm-1', role: UserRole.MANAGER, siteId: 'site-1' }, 'MASKED'],
        ['MANAGER of another site', { userId: 'x', role: UserRole.MANAGER, siteId: 'site-2' }, 'MASKED'],
        ['approver who is ICT elsewhere', { userId: 'gm-1', role: UserRole.AGENT, siteId: 'site-2' }, 'MASKED'],
    ];
    it.each(cases)('%s gets the right copy, and it is audited without the password', async (_who, viewer, copy) => {
        const { service, audit } = await issued();
        const { buffer, fileName } = await service.renderPdf(viewer, 't-1');
        expect(buffer.equals(copy === 'FULL' ? FULL : SHARED)).toBe(true);
        expect(fileName).not.toContain('Fiktif');
        const [entry] = (copy === 'FULL' ? audit.log : audit.logAsync).mock.calls[0] as unknown as [Record<string, unknown>];
        expect(entry).toMatchObject({ userId: viewer.userId, action: AuditAction.EFORM_DOCUMENT_DOWNLOADED, entityId: 'ef-1', newValue: { version: 5, copy } });
        expect(JSON.stringify(entry)).not.toContain('Fiktif');
        expect(audit.log.mock.calls.length + audit.logAsync.mock.calls.length).toBe(1);
    });

    it.each([UserRole.USER, UserRole.AGENT_ORACLE])('%s outside the request gets nothing', async (role) => {
        const { service, audit } = await issued();
        await expect(service.renderPdf({ userId: 'x', role, siteId: 'site-1' }, 't-1')).rejects.toThrow('Tidak berhak');
        await expect(service.renderPdf({ userId: 'x', role: UserRole.AGENT, siteId: 'site-2' }, 't-1')).rejects.toThrow();
        expect(audit.log).not.toHaveBeenCalled();
    });

    it('nothing is disclosed when the audit entry cannot be written', async () => {
        const { service, audit } = await issued();
        audit.log.mockRejectedValue(new Error('db down'));
        await expect(service.renderPdf(cases[0][1], 't-1')).rejects.toThrow('db down');
    });

    it('a document without a password has one copy, for everyone', async () => {
        const { service, row, files, audit } = await issued({ full: null });
        expect(row.fullPdfName).toBeNull();
        expect(files()).toHaveLength(1);
        expect((await service.renderPdf(cases[0][1], 't-1')).buffer.equals(SHARED)).toBe(true);
        expect(audit.logAsync).toHaveBeenCalledWith(expect.objectContaining({ newValue: expect.objectContaining({ copy: 'SHARED' }) }));
    });

    it('hardware documents are served as before, without an e-form audit entry', async () => {
        const { service, audit, ctx } = await issued({ full: null });
        Object.assign(ctx, { eform: null, hardware: { id: 'hr-1' } });
        const { buffer, fileName } = await service.renderPdf(cases[5][1], 't-1');
        expect(buffer.equals(SHARED)).toBe(true);
        expect(fileName).toBe('999999-TST-0001_v5.pdf');
        expect(audit.log.mock.calls.length + audit.logAsync.mock.calls.length).toBe(0);
    });

    it('a changed server key is said plainly instead of handing out the masked copy as if it were complete', async () => {
        const { service, config } = await issued();
        config.key = 'cd';
        await expect(service.renderPdf(cases[0][1], 't-1')).rejects.toThrow('tidak bisa dibuka');
        expect((await service.renderPdf(cases[5][1], 't-1')).buffer.equals(SHARED)).toBe(true);
    });
});
