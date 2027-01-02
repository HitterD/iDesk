import { describe, expect, it } from 'vitest';
import type { FlowPhase, RequestFlowView } from '../flowTypes';
import { stageInfo } from '../progress';

function v(over: Partial<RequestFlowView> & { phase: FlowPhase }): RequestFlowView {
    return {
        kind: 'HARDWARE', phaseLabel: '', route: 'MANAGER', managerId: 'm', gmId: null, hardwareSource: 'NON_BUDGET', returnedReason: null,
        rescheduleCount: 0, documentVersion: 1, revisions: [], viewerRoleInFlow: 'ICT',
        hardware: { requestId: 'hr-1', requestNumber: 'HR-1', division: 'QC', recipients: [], items: [], schedule: null, assets: [] }, ...over,
    };
}

describe('stageInfo', () => {
    it('hardware has five stages and the current one follows the phase', () => {
        const { stages, curIdx } = stageInfo(v({ phase: 'procure' }));
        expect(stages.map((s) => s.name)).toEqual(['Pengajuan', 'Review & persetujuan', 'Pengadaan barang', 'Pemasangan', 'Selesai']);
        expect(stages[curIdx].name).toBe('Pengadaan barang');
        expect(stages[0].state).toBe('done');
        expect(stages[1].state).toBe('done');
        expect(stages[3].state).toBe('future');
    });

    it('IT stock skips the procurement stage', () => {
        const { stages } = stageInfo(v({ phase: 'schedule', hardwareSource: 'IT_STOCK' }));
        expect(stages.find((s) => s.name === 'Barang (dari stok IT)')!.skipped).toBe(true);
    });

    it('route NONE skips manager and GM; route MANAGER skips only GM', () => {
        const none = stageInfo(v({ phase: 'procure', route: 'NONE' })).stages[1].subs;
        expect(none.filter((s) => s.state === 'skip').map((s) => s.k)).toEqual(['appr_mgr', 'appr_gm']);
        const mgr = stageInfo(v({ phase: 'appr_mgr', route: 'MANAGER' })).stages[1].subs;
        expect(mgr.find((s) => s.k === 'appr_gm')!.state).toBe('skip');
        expect(mgr.find((s) => s.k === 'appr_mgr')!.state).toBe('cur');
    });

    it('no signer named: no step for a signed form, nothing waits on one', () => {
        const eform = { formType: 'VPN', approvalMode: 'PAPER_UPLOAD' as const, needsSignedForm: false, documentNumber: 'F', startDate: '', endDate: null, fields: {}, hasCredentials: false, requiresGm: false };
        const { stages, curIdx } = stageInfo(v({ kind: 'EFORM', phase: 'fulfill', route: 'NONE', hardware: undefined, eform }));
        expect(stages.map((s) => s.name)).toEqual(['Pengajuan', 'Pemberian akses', 'Selesai']);
        expect(curIdx).toBe(1);
        expect(JSON.stringify(stages)).not.toContain('ber-TTD');
        const signed = stageInfo(v({ kind: 'EFORM', phase: 'upload', hardware: undefined, eform: { ...eform, needsSignedForm: true }, approvals: [{ role: 'GM', label: 'GM', name: 'Sari', signed: false, signedAt: null }] }));
        expect(signed.stages[1].subs[0].people).toEqual(['GM: Sari']);
    });

    it('an e-form has an access stage instead of the hardware stages', () => {
        const eform = { formType: 'VPN', documentNumber: 'F', startDate: '', endDate: null, fields: {}, hasCredentials: false, requiresGm: false };
        const { stages } = stageInfo(v({ kind: 'EFORM', phase: 'fulfill', hardware: undefined, eform }));
        expect(stages.map((s) => s.name)).toEqual(['Pengajuan', 'Review & persetujuan', 'Pemberian akses', 'Selesai']);
    });

    it('done marks every stage done', () => {
        expect(stageInfo(v({ phase: 'done' })).stages.every((s) => s.state === 'done')).toBe(true);
    });

    it('PAPER_UPLOAD e-form shows 4 simple stages (Pengajuan > Form ber-TTD > Pemberian akses > Selesai)', () => {
        const baseEform = { formType: 'VPN', documentNumber: 'F/ICT/04/0200', startDate: '2026-12-01', endDate: '2027-02-28', approvalMode: 'PAPER_UPLOAD' as const, fields: {}, hasCredentials: false, requiresGm: true };
        const uploadPhase = stageInfo(v({ kind: 'EFORM', phase: 'upload', hardware: undefined, eform: baseEform }));
        expect(uploadPhase.stages.map((s) => s.name)).toEqual(['Pengajuan', 'Form ber-TTD', 'Pemberian akses', 'Selesai']);
        expect(uploadPhase.curIdx).toBe(1);
        expect(uploadPhase.stages[0].state).toBe('done');
        expect(uploadPhase.stages[1].state).toBe('cur');

        const ictPhase = stageInfo(v({ kind: 'EFORM', phase: 'fulfill', hardware: undefined, eform: baseEform }));
        expect(ictPhase.curIdx).toBe(2);
        expect(ictPhase.stages[1].state).toBe('done');
        expect(ictPhase.stages[2].state).toBe('cur');

        const donePhase = stageInfo(v({ kind: 'EFORM', phase: 'done', hardware: undefined, eform: baseEform }));
        expect(donePhase.stages.every((s) => s.state === 'done')).toBe(true);

        const closedPhase = stageInfo(v({
            kind: 'EFORM', phase: 'rejected', hardware: undefined, administrativeClosureReason: 'Form belum diunggah', eform: baseEform,
        }));
        expect(closedPhase.stages.flatMap((s) => s.subs).map((s) => s.label)).not.toContain('Akses aktif');
    });

    it('PAPER_UPLOAD lists the signers with their titles under Form ber-TTD', () => {
        const eform = { formType: 'VPN', documentNumber: 'F/1', startDate: '2026-12-01', endDate: null, approvalMode: 'PAPER_UPLOAD' as const, fields: {}, hasCredentials: false, requiresGm: true };
        const approvals = [
            { role: 'MANAGER' as const, label: 'Atasan', name: 'Budi', jobTitle: 'Kepala QC', signed: false, signedAt: null },
            { role: 'GM' as const, label: 'GM', name: 'Sari', jobTitle: null, signed: false, signedAt: null },
        ];
        const { stages } = stageInfo(v({ kind: 'EFORM', phase: 'upload', hardware: undefined, eform, approvals }));
        expect(stages[1].subs[0].people).toEqual(['Atasan: Budi · Kepala QC', 'GM: Sari']);
    });

    it('IN_APP names the signer and title on the signing step', () => {
        const approvals = [{ role: 'MANAGER' as const, label: 'Atasan', name: 'Budi', jobTitle: 'Kepala QC', signed: false, signedAt: null }];
        const { stages } = stageInfo(v({ kind: 'EFORM', phase: 'appr_mgr', route: 'MANAGER', hardware: undefined, eform: { formType: 'VPN', documentNumber: 'F/1', startDate: '', endDate: null, approvalMode: 'IN_APP', fields: {}, hasCredentials: false, requiresGm: false }, approvals }));
        expect(stages.flatMap((s) => s.subs).find((s) => s.k === 'appr_mgr')?.who).toBe('Budi · Kepala QC');
    });

    it('direct handover marks Pemasangan done with "Diserahkan langsung (tanpa jadwal)" (#5)', () => {
        const { stages } = stageInfo(v({
            phase: 'confirm',
            hardwareSource: 'IT_STOCK',
            hardware: { requestId: 'hr-1', requestNumber: 'HR-1', division: 'QC', recipients: [], items: [], schedule: null, assets: [], directHandover: true },
        }));
        const installStage = stages.find((s) => s.name === 'Pemasangan')!;
        expect(installStage.state).toBe('done');
        expect(installStage.subs[0].who).toBe('Diserahkan langsung (tanpa jadwal)');
    });
});

describe('stageInfo, the closing step', () => {
    const closing = (over: Parameters<typeof v>[0]) => stageInfo(v(over)).stages.at(-1)!.subs[0];

    it('before the end, says the ticket also closes without an answer', () => {
        expect(closing({ phase: 'confirm' })).toMatchObject({ label: 'Konfirmasi pemohon', who: 'Pemohon mengonfirmasi, atau tiket tertutup otomatis' });
    });

    it('once done, does not claim a confirmation that may have been skipped', () => {
        expect(closing({ phase: 'done' })).toMatchObject({ label: 'Permintaan selesai', who: 'Pemasangan selesai', state: 'done' });
        expect(closing({ phase: 'done', kind: 'EFORM' })).toMatchObject({ label: 'Akses aktif', who: 'Tiket ditutup', state: 'done' });
    });

    it.each(['PAPER_UPLOAD', 'IN_APP'] as const)('%s, RESOLVED: the last step is still running and says when the ticket closes (WIB)', (approvalMode) => {
        const eform = { formType: 'VPN', documentNumber: 'F/1', startDate: '', endDate: null, approvalMode, fields: {}, hasCredentials: true, requiresGm: true };
        const { stages, curIdx } = stageInfo(v({ phase: 'done', kind: 'EFORM', hardware: undefined, eform, grantedBy: { name: 'Nadia', at: '2026-12-23T08:30:00Z' }, resolved: { autoCloseAt: '2026-12-24T08:30:00Z' } }));
        expect(curIdx).toBe(3);
        expect(stages[3]).toMatchObject({ state: 'cur', subs: [{ label: 'Resolved', who: 'Tertutup otomatis 24 Des, 15.30' }] });
        expect(stages[2]).toMatchObject({ state: 'done', subs: [{ who: 'Nadia, 23 Des, 15.30' }] });
    });

    it('a reported issue shows on the access step, with who and when', () => {
        const { stages, curIdx } = stageInfo(v({ phase: 'fulfill', kind: 'EFORM', hardware: undefined, accessIssue: { note: 'Password salah', byName: 'Rangga', at: '2026-12-23T08:38:00Z' } }));
        expect(curIdx).toBe(2);
        expect(stages[2].subs[0]).toMatchObject({ label: 'Pemohon melaporkan akses belum berfungsi', who: 'Rangga, 23 Des, 15.38' });
    });

    it('VPN 2027 shows Kadep, Kadiv, and GM signers and uses digital-first upload wording', () => {
        const eform = { formType: 'VPN', documentNumber: 'F/2027', startDate: '2027-01-01', endDate: '2027-12-31', approvalMode: 'PAPER_UPLOAD' as const, fields: {}, hasCredentials: false, requiresGm: true };
        const approvals = [
            { role: 'MANAGER' as const, label: 'Kadep', name: 'Rima Putri', jobTitle: 'Kepala Departemen', signed: false, signedAt: null },
            { role: 'KADIV' as const, label: 'Kadiv', name: 'Raka Putra', jobTitle: 'Kepala Divisi', signed: false, signedAt: null },
            { role: 'GM' as const, label: 'GM', name: 'Bimo Hartanto', jobTitle: 'GM', signed: false, signedAt: null },
        ];
        const { stages } = stageInfo(v({ kind: 'EFORM', phase: 'upload', signerRuleVersion: 'VPN_2027', hardware: undefined, eform, approvals }));
        expect(stages[1].subs[0].label).toMatch(/digital/i);
        expect(stages[1].subs[0].people).toEqual([
            'Kadep: Rima Putri · Kepala Departemen',
            'Kadiv: Raka Putra · Kepala Divisi',
            'GM: Bimo Hartanto · GM',
        ]);
    });
});
