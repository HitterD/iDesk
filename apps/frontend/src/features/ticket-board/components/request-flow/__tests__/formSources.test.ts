import { describe, expect, it } from 'vitest';
import type { FlowRevision, RequestFlowView, SignedUploadVersion } from '../flowTypes';
import { formOrigin, formSources, paperWarning, storedSources, usableUploads } from '../formSources';
import { grantsWithForm } from '../requestFinalStep';

const upload = (version: number, status: SignedUploadVersion['status']): SignedUploadVersion => ({
    id: `u${version}`, version, status, revisionReason: null, uploadedById: 'req', uploadedByName: 'Budi', reviewedById: null, reviewedAt: null,
    createdAt: '2026-12-23T07:20:00Z', files: [{ id: `f${version}`, fileName: `form ${version}.pdf`, mimeType: 'application/pdf', sizeBytes: version * 100 }],
});
const revision = (version: number, label: string, over: Partial<FlowRevision> = {}): FlowRevision => ({ version, kind: 'GEN', label, actorName: 'Rina', createdAt: '2026-12-22T00:00:00Z', ...over });
const view = (over: { uploads?: SignedUploadVersion[]; revisions?: FlowRevision[]; phase?: string; mode?: string; formType?: string; kind?: string } = {}) => ({
    kind: over.kind ?? 'EFORM', phase: over.phase ?? 'fulfill', revisions: over.revisions ?? [revision(1, 'Dibuat dari pengajuan')],
    eform: { formType: over.formType ?? 'VPN', approvalMode: over.mode ?? 'PAPER_UPLOAD', signedUploads: over.uploads ?? [] },
}) as unknown as RequestFlowView;

describe('which signed forms can be used', () => {
    it('newest first; a voided or refused version takes every older one with it', () => {
        expect(usableUploads([upload(1, 'SUPERSEDED'), upload(2, 'PENDING_REVIEW')]).map((u) => u.version)).toEqual([2, 1]);
        expect(usableUploads([upload(1, 'VALIDATED'), upload(2, 'STALE')])).toEqual([]);
        expect(usableUploads([upload(3, 'PENDING_REVIEW'), upload(1, 'SUPERSEDED'), upload(2, 'REVISION_REQUESTED')]).map((u) => u.version)).toEqual([3]);
    });

    it('a discarded file leaves the older versions in use', () => {
        expect(usableUploads([upload(1, 'SUPERSEDED'), upload(2, 'DISCARDED')]).map((u) => u.version)).toEqual([1]);
    });

    it('a scan imported with a paper signature counts until the answers were edited', () => {
        const scan = revision(3, 'Impor scan TTD basah', { kind: 'IMP', hasScan: true });
        expect(storedSources(view({ mode: 'IN_APP', revisions: [scan] }))).toMatchObject([{ kind: 'scan', version: 3 }]);
        expect(storedSources(view({ mode: 'IN_APP', revisions: [scan, revision(4, 'Isian diubah oleh Budi')] }))).toEqual([]);
    });

    it('chat files come after the stored forms, without the one that was already brought in', () => {
        const messages = [{ id: 'm', createdAt: '2026-12-23T08:00:00Z', sender: { id: 'req', fullName: 'Budi' }, attachments: ['/uploads/a.pdf', '/uploads/b.pdf'],
            attachmentInfo: [{ path: '/uploads/a.pdf', name: 'form 1.pdf', size: 100, mime: 'application/pdf' }, { path: '/uploads/b.pdf', name: 'form 1.pdf', size: 999, mime: 'application/pdf' }] }];
        expect(formSources(view({ uploads: [upload(1, 'PENDING_REVIEW')] }), messages as never, 'req').map((s) => s.key)).toEqual(['u1', '/uploads/b.pdf']);
    });
});

describe('chat files', () => {
    it('the requester\'s own files come before what ICT sent later', () => {
        const at = (id: string, hour: string, sender: string) => ({ id, createdAt: `2026-12-23T${hour}:00:00Z`, sender: { id: sender, fullName: sender }, attachments: [`/uploads/${id}.pdf`] });
        expect(formSources(view(), [at('a', '08', 'req'), at('b', '09', 'ict'), at('c', '10', 'req')] as never, 'req').map((s) => s.name)).toEqual(['c.pdf', 'a.pdf', 'b.pdf']);
    });
});

describe('paperWarning', () => {
    it('warns about another ticket and an unreadable QR, not about our own form or a draft printed before sending', () => {
        expect(paperWarning('221226-TST-0001/v2', '221226-TST-0001', 'VPN')).toBeNull();
        expect(paperWarning('DRAFT-VPN/v1', '221226-TST-0001', 'VPN')).toBeNull();
        expect(paperWarning('DRAFT-WEBSITE/v1', '221226-TST-0001', 'VPN')).toMatch(/dokumen lain/);
        expect(paperWarning('221226-TST-0009/v1', '221226-TST-0001', 'VPN')).toMatch(/dokumen lain/);
        expect(paperWarning(null, '221226-TST-0001', 'VPN')).toMatch(/tidak terbaca/);
        expect(paperWarning('221226-TST-0009/v1', '', 'VPN')).toBeNull();
    });
});

describe('grantsWithForm: which requests are finished with "Berikan akses"', () => {
    it.each([
        ['paper form, uploaded', view(), true],
        ['paper form, still waiting for it', view({ phase: 'upload' }), true],
        ['older request waiting on a signature', view({ mode: 'IN_APP', phase: 'appr_gm' }), true],
        ['older request with an imported scan', view({ mode: 'IN_APP', revisions: [revision(3, 'Impor', { hasScan: true })] }), true],
        ['older request signed entirely in the app', view({ mode: 'IN_APP' }), false],
        ['Synology NAS', view({ mode: 'IN_APP', formType: 'SYNOLOGY_NAS' }), false],
        ['a finished request', view({ phase: 'done' }), false],
        ['hardware', view({ kind: 'HARDWARE', phase: 'appr_gm' }), false],
    ])('%s: %#', (_name, request, expected) => {
        expect(grantsWithForm(request)).toBe(expected);
    });
});

describe('formOrigin uploader attribution', () => {
    it('shows uploader name for direct upload and when a chat file was attached by someone else', () => {
        expect(formOrigin({ uploadedByName: 'Nadia Kusuma', files: [{ id: 'f1', fileName: 'a.pdf', mimeType: 'application/pdf', sizeBytes: 10 }] })).toBe('Upload Nadia Kusuma');
        expect(formOrigin({ uploadedByName: 'Nadia Kusuma', files: [{ id: 'f2', fileName: 'b.pdf', mimeType: 'application/pdf', sizeBytes: 10, chat: { path: '/x.pdf', senderName: 'Rina Kirana' } }] })).toBe('Chat Rina Kirana · diunggah Nadia Kusuma');
        expect(formOrigin({ uploadedByName: 'Rina Kirana', files: [{ id: 'f3', fileName: 'c.pdf', mimeType: 'application/pdf', sizeBytes: 10, chat: { path: '/y.pdf', senderName: 'Rina Kirana' } }] })).toBe('Chat Rina Kirana');
    });

    it('falls back to "Upload ICT" when uploader is not the requester and name is missing', () => {
        expect(formOrigin({ uploadedById: 'it-1', uploadedByName: '', files: [{ id: 'f1', fileName: 'a.pdf', mimeType: 'application/pdf', sizeBytes: 10 }] }, 'req-1')).toBe('Upload ICT');
        expect(formOrigin({ uploadedById: 'req-1', uploadedByName: '', files: [{ id: 'f1', fileName: 'a.pdf', mimeType: 'application/pdf', sizeBytes: 10 }] }, 'req-1')).toBe('Upload pemohon');
        expect(formOrigin({ uploadedById: 'it-1', uploadedByName: null, files: [{ id: 'f1', fileName: 'a.pdf', mimeType: 'application/pdf', sizeBytes: 10 }] })).toBe('Upload pemohon');
    });
});
