import { describe, expect, it } from 'vitest';
import type { FlowPhase, FlowSchedule, RequestFlowView, ViewerRoleInFlow } from '../flowTypes';
import { nextStep } from '../nextStep';

const SLOTS = [{ start: '2026-11-24T02:00:00Z', end: '2026-11-24T04:00:00Z' }, { start: '2026-11-25T02:00:00Z', end: '2026-11-25T04:00:00Z' }];
const schedule = (over: Partial<FlowSchedule> = {}): FlowSchedule => ({ id: 's-1', slots: SLOTS, chosen: null, technicianName: 'Yudi', status: 'PROPOSED_AWAITING_USER', resched: 0, note: null, ...over });
const hw = (sched: FlowSchedule | null = null) => ({ requestId: 'hr-1', requestNumber: 'HR-1', division: 'QC', recipients: ['Leony'], items: [], schedule: sched, assets: [] });

function view(over: Partial<RequestFlowView> & { phase: FlowPhase }): RequestFlowView {
    return {
        kind: 'HARDWARE', phaseLabel: '', route: 'MANAGER', managerId: 'm', gmId: null, hardwareSource: 'NON_BUDGET', returnedReason: null,
        rescheduleCount: 0, documentVersion: 3, revisions: [], viewerRoleInFlow: 'ICT', hardware: hw(), ...over,
    };
}
function eform(over: Partial<RequestFlowView> & { phase: FlowPhase }, formType = 'VPN', endDate: string | null = '2026-12-31'): RequestFlowView {
    return view({
        kind: 'EFORM', hardware: undefined,
        eform: { formType, documentNumber: 'F/1', startDate: '2026-11-01', endDate, fields: {}, hasCredentials: true, requiresGm: false }, ...over,
    });
}
const as = (v: RequestFlowView, role: ViewerRoleInFlow) => nextStep({ ...v, viewerRoleInFlow: role });

describe('nextStep: IT', () => {
    it('review: one primary button, reject hides in the menu', () => {
        const n = as(view({ phase: 'review' }), 'ICT');
        expect(n).toMatchObject({ mine: true, primary: { act: 'review', label: 'Tinjau sekarang' } });
        expect(n.second).toBeUndefined();
        expect(n.more.map((m) => m.act)).toContain('rejectIT');
    });

    it.each(['appr_mgr', 'appr_gm'] as const)('%s: nothing to do, a gentle reminder and paper signing in the menu', (phase) => {
        const n = as(view({ phase }), 'ICT');
        expect(n.mine).toBe(false);
        expect(n.primary).toBeUndefined();
        expect(n.second?.act).toBe('remind');
        expect(n.more.map((m) => m.act)).toContain('paper');
    });

    it('procure: record the purchase', () => {
        expect(as(view({ phase: 'procure' }), 'ICT')).toMatchObject({ mine: true, primary: { act: 'procure' }, second: { act: 'editItems' } });
    });

    it('delivery: confirm the goods arrived', () => {
        expect(as(view({ phase: 'delivery' }), 'ICT')).toMatchObject({ mine: true, primary: { act: 'arrived' } });
    });

    it('schedule: propose slots; wait for the requester once slots exist and none is chosen', () => {
        const nonStock = as(view({ phase: 'schedule' }), 'ICT');
        expect(nonStock).toMatchObject({ mine: true, primary: { act: 'schedule' } });
        expect(nonStock.second).toBeUndefined();
        const stockReady = as(view({ phase: 'schedule', hardwareSource: 'IT_STOCK' }), 'ICT');
        expect(stockReady.primary).toMatchObject({ act: 'schedule', label: 'Usulkan jadwal' });
        expect(stockReady.second).toMatchObject({ act: 'directHandover', label: 'Serahkan langsung' });
        expect(as(view({ phase: 'schedule', hardwareSource: 'IT_STOCK' }), 'REQUESTER').second).toBeUndefined();

        const waiting = as(view({ phase: 'schedule', hardwareSource: 'IT_STOCK', hardware: hw(schedule()) }), 'ICT');
        expect(waiting.mine).toBe(false);
        expect(waiting.primary).toBeUndefined();
        expect(waiting.second).toMatchObject({ act: 'resolveWithoutRequester', label: 'Resolved' });
        expect(waiting.more.map((m) => m.act)).toContain('pickSlot');
    });

    it('schedule after the requester asked for another time: shows the count and asks for new slots', () => {
        const n = as(view({ phase: 'schedule', rescheduleCount: 1, hardware: hw(schedule({ chosen: null, status: 'RESCHEDULE_REQUESTED', resched: 1 })) }), 'ICT');
        expect(n.title).toContain('1/3');
        expect(n.primary?.act).toBe('schedule');
    });

    it('install: start first, then finish with the asset codes', () => {
        expect(as(view({ phase: 'install', hardware: hw(schedule({ chosen: 0, status: 'CONFIRMED' })) }), 'ICT').primary?.act).toBe('startInstall');
        expect(as(view({ phase: 'install', hardware: hw(schedule({ chosen: 0, status: 'IN_PROGRESS' })) }), 'ICT').primary?.act).toBe('installDone');
    });

    it('fulfill: credentials for VPN, "Akses sudah aktif" for NAS', () => {
        expect(as(eform({ phase: 'fulfill' }), 'ICT').primary).toMatchObject({ act: 'fulfill', label: 'Isi kredensial' });
        expect(as(eform({ phase: 'fulfill' }, 'SYNOLOGY_NAS'), 'ICT').primary).toMatchObject({ act: 'fulfill', label: 'Akses sudah aktif' });
    });

    it('confirm: IT only waits, and may confirm on behalf from the menu', () => {
        const n = as(view({ phase: 'confirm' }), 'ICT');
        expect(n.mine).toBe(false);
        expect(n.more.map((m) => m.act)).toContain('confirmOnBehalf');
    });
});

describe('nextStep: requester, approver, observer', () => {
    it('requester confirms a finished install: a primary yes and a secondary issue button', () => {
        expect(as(view({ phase: 'confirm' }), 'REQUESTER')).toMatchObject({ mine: true, primary: { act: 'confirm', label: 'Ya, sudah berfungsi' }, second: { act: 'reportIssue' } });
    });

    it('requester cannot pick retired slots after requesting a reschedule', () => {
        const n = as(view({ phase: 'schedule', hardware: hw(schedule({ status: 'RESCHEDULE_REQUESTED' })) }), 'REQUESTER');
        expect(n.primary).toBeUndefined();
    });

    it('requester picks a slot when IT proposed some', () => {
        expect(as(view({ phase: 'schedule', hardware: hw(schedule()) }), 'REQUESTER')).toMatchObject({ mine: true, primary: { act: 'pickSlot' } });
    });

    it('requester of an e-form tries the access: yes / issue, and may view the credentials', () => {
        const n = as(eform({ phase: 'confirm' }), 'REQUESTER');
        expect(n).toMatchObject({ mine: true, primary: { act: 'confirm', label: 'Ya, berhasil' }, second: { act: 'reportIssue' } });
        expect(n.more.map((m) => m.act)).toContain('showCred');
    });

    it('the approver whose turn it is gets one green button; the other approver only waits', () => {
        expect(as(view({ phase: 'appr_mgr' }), 'APPROVER_CURRENT')).toMatchObject({ mine: true, primary: { act: 'approve' } });
        const other = as(view({ phase: 'appr_gm' }), 'APPROVER');
        expect(other.mine).toBe(false);
        expect(other.primary).toBeUndefined();
    });

    it('an observer sees who the request waits for and nothing to press', () => {
        const n = as(view({ phase: 'procure' }), 'OBSERVER');
        expect(n.mine).toBe(false);
        expect(n.primary).toBeUndefined();
        expect(n.title).toMatch(/Sedang diproses/);
    });

    it('a requester has nothing to do while IT works on it', () => {
        const n = as(view({ phase: 'procure' }), 'REQUESTER');
        expect(n.mine).toBe(false);
        expect(n.primary).toBeUndefined();
    });
});

describe('nextStep: the ends', () => {
    it('done: an e-form with an end date offers renewal and the credentials to its requester', () => {
        const n = as(eform({ phase: 'done' }), 'REQUESTER');
        expect(n).toMatchObject({ primary: { act: 'renew' }, second: { act: 'showCred' } });
        expect(n.title).toContain('Akses aktif sampai');
    });

    it('done: a permanent e-form access has no renewal', () => {
        expect(as(eform({ phase: 'done' }, 'VPN', null), 'REQUESTER').primary).toBeUndefined();
    });

    it('done: a hardware ticket only links to the final document', () => {
        expect(as(view({ phase: 'done' }), 'ICT')).toMatchObject({ title: 'Tiket selesai', second: { act: 'tabDoc' } });
    });

    it('rejected: says so and offers nothing', () => {
        const n = as(view({ phase: 'rejected' }), 'ICT');
        expect(n.title).toBe('Permintaan ditolak');
        expect(n.primary).toBeUndefined();
    });

    it('rejected E-Form distinguishes administrative closure from ordinary rejection and includes ICT reason', () => {
        const closed = as(eform({ phase: 'rejected', administrativeClosureReason: 'Bukti tanda tangan belum diunggah' }), 'REQUESTER');
        expect(closed.title).toBe('Ditutup tanpa pemberian akses');
        expect(closed.sub).toContain('Bukti tanda tangan belum diunggah');
        expect(closed.sub).toMatch(/tidak ada akses|kredensial/i);
        expect(closed.primary).toBeUndefined();

        const rejected = as(eform({ phase: 'rejected' }), 'REQUESTER');
        expect(rejected.title).toBe('Permintaan ditolak');
    });
});

describe('nextStep: cancel the request', () => {
    const cancelAct = (v: RequestFlowView, role: ViewerRoleInFlow) => as(v, role).more.map((m) => m.act).includes('cancelReq');

    it.each(['review', 'appr_mgr', 'appr_gm'] as const)('the e-form requester can withdraw while %s', (phase) => {
        expect(cancelAct(view({ kind: 'EFORM', phase }), 'REQUESTER')).toBe(true);
    });

    it.each(['upload', 'procure', 'delivery', 'schedule', 'install', 'confirm', 'done', 'rejected'] as const)('the e-form requester cannot withdraw at %s', (phase) => {
        expect(cancelAct(view({ kind: 'EFORM', phase }), 'REQUESTER')).toBe(false);
    });

    it.each(['review'] as const)('the hardware requester can withdraw while %s', (phase) => {
        expect(cancelAct(view({ kind: 'HARDWARE', phase }), 'REQUESTER')).toBe(true);
    });

    it.each(['procure', 'delivery', 'schedule', 'install', 'confirm', 'done', 'rejected'] as const)('the hardware requester cannot withdraw at %s', (phase) => {
        expect(cancelAct(view({ kind: 'HARDWARE', phase }), 'REQUESTER')).toBe(false);
    });

    it.each(['review', 'procure', 'delivery', 'schedule', 'install'] as const)('IT can cancel hardware while %s', (phase) => {
        expect(cancelAct(view({ kind: 'HARDWARE', phase }), 'ICT')).toBe(true);
    });

    it.each(['confirm', 'done', 'rejected'] as const)('IT cannot cancel hardware at %s', (phase) => {
        expect(cancelAct(view({ kind: 'HARDWARE', phase }), 'ICT')).toBe(false);
    });

    it.each(['review', 'upload', 'appr_mgr', 'appr_gm', 'fulfill', 'confirm'] as const)('IT can cancel e-form while %s', (phase) => {
        expect(cancelAct(view({ kind: 'EFORM', phase }), 'ICT')).toBe(true);
    });

    it.each(['done', 'rejected'] as const)('IT cannot cancel e-form at %s', (phase) => {
        expect(cancelAct(view({ kind: 'EFORM', phase }), 'ICT')).toBe(false);
    });

    it('respects explicit view.canCancel from the backend', () => {
        expect(cancelAct(view({ phase: 'review', canCancel: false }), 'ICT')).toBe(false);
        expect(cancelAct(view({ phase: 'confirm', canCancel: true }), 'ICT')).toBe(true);
    });

    it('cancel is marked dangerous and is never the primary button', () => {
        const n = as(view({ phase: 'review' }), 'REQUESTER');
        expect(n.more.find((m) => m.act === 'cancelReq')?.danger).toBe(true);
        expect(n.primary?.act).not.toBe('cancelReq');
    });
});

describe('nextStep: only the assigned technician starts the installation', () => {
    const confirmed = (technicianId: string | null) => view({ phase: 'install', hardware: hw(schedule({ chosen: 0, status: 'CONFIRMED', technicianId, technicianName: 'Yudi' })) });

    it('the assigned technician gets the start button', () => {
        expect(nextStep(confirmed('tech-1'), 'tech-1').primary?.act).toBe('startInstall');
    });

    it('another IT person at the same site can still finish the install, without a start button (#6)', () => {
        const n = nextStep(confirmed('tech-1'), 'it-2');
        expect(n.primary?.act).toBe('installDone');
        expect(n.mine).toBe(true);
        expect(n.sub).toContain('Yudi');
        expect(n.more.map((m) => m.act)).not.toContain('startInstall');
    });

    it('flags missed CONFIRMED schedules for ICT and requester without flagging IN_PROGRESS (#7)', () => {
        const missedView = view({
            phase: 'install',
            installScheduleMissed: true,
            hardware: hw(schedule({ chosen: 0, status: 'CONFIRMED', technicianId: 'tech-1', technicianName: 'Yudi' })),
        });
        expect(nextStep(missedView, 'tech-1').missedSchedule).toBe(true);
        expect(nextStep(missedView, 'it-2').missedSchedule).toBe(true);
        expect(nextStep({ ...missedView, viewerRoleInFlow: 'REQUESTER' }, 'req-1')).toMatchObject({
            missedSchedule: true,
            title: 'Jadwal pemasangan terlewat',
        });

        const runningView = view({
            phase: 'install',
            installScheduleMissed: true,
            hardware: hw(schedule({ chosen: 0, status: 'IN_PROGRESS', technicianId: 'tech-1', technicianName: 'Yudi' })),
        });
        expect(nextStep(runningView, 'tech-1').missedSchedule).toBeUndefined();
    });

    it('without a viewer id, or a technician on record, the start button stays', () => {
        expect(nextStep(confirmed('tech-1')).primary?.act).toBe('startInstall');
        expect(nextStep(confirmed(null), 'it-2').primary?.act).toBe('startInstall');
    });
});

describe('nextStep: PAPER_UPLOAD simple E-Form flow', () => {
    const paperView = (phase: FlowPhase, rev?: string) => view({
        kind: 'EFORM',
        phase,
        hardware: undefined,
        eform: {
            formType: 'VPN', documentNumber: 'F/01', startDate: '2026-12-01', endDate: '2027-02-28',
            approvalMode: 'PAPER_UPLOAD', fields: {}, hasCredentials: false, requiresGm: true,
            signedUploads: rev ? [{ id: 'u1', version: 1, status: 'REVISION_REQUESTED', revisionReason: rev, uploadedById: 'u-1', reviewedById: 'it-1', reviewedAt: '2026-12-01', createdAt: '2026-12-01', files: [] }] : [],
        },
    });

    it('requester on upload phase can upload, download PDF, and print the form, also when ICT asked for another one', () => {
        const initial = as(paperView('upload'), 'REQUESTER');
        expect(initial).toMatchObject({
            mine: true,
            primary: { act: 'uploadSigned', label: 'Upload form ber-TTD' },
            second: { act: 'downloadForm', label: 'Unduh PDF' },
        });
        expect(initial.more).toContainEqual(expect.objectContaining({ act: 'printForm', label: 'Cetak form' }));
        const withRev = as(paperView('upload', 'Kurang TTD GM'), 'REQUESTER');
        expect(withRev).toMatchObject({
            mine: true,
            primary: { act: 'uploadSigned', label: 'Upload form ber-TTD' },
            second: { act: 'downloadForm', label: 'Unduh PDF' },
        });
        expect(withRev.more).toContainEqual(expect.objectContaining({ act: 'printForm', label: 'Cetak form' }));
        expect(withRev.sub).toContain('Kurang TTD GM');
    });

    it('ICT gives access from the upload phase on; closing without access is in the menu, Minta revisi after the upload', () => {
        const uploadIt = as(paperView('upload'), 'ICT');
        expect(uploadIt).toMatchObject({ mine: false, title: 'Menunggu form ber-TTD', second: { act: 'fulfill', label: 'Berikan akses' } });
        expect(uploadIt.more).toContainEqual(expect.objectContaining({ act: 'resolveWithoutRequester', label: 'Tutup tanpa pemberian akses' }));
        expect(as(paperView('fulfill'), 'ICT')).toMatchObject({
            mine: true,
            primary: { act: 'fulfill', label: 'Berikan akses' },
        });
        expect(as(paperView('fulfill'), 'ICT').second).toBeUndefined();
        expect(as(paperView('fulfill', 'Kurang TTD GM'), 'ICT')).toMatchObject({
            mine: true,
            primary: { act: 'fulfill', label: 'Berikan akses' },
            second: { act: 'reviseSigned', label: 'Minta revisi' },
        });
    });

    it('e-form waiting on a signature: ICT can give access right away, the reminder moves to the menu', () => {
        const n = as(eform({ phase: 'appr_gm' }), 'ICT');
        expect(n).toMatchObject({ mine: false, second: { act: 'fulfill', label: 'Berikan akses' } });
        expect(n.more.map((m) => m.act)).toContain('remind');
    });

    it('an access given earlier is never called "not given" when the request is closed without a new form', () => {
        const base = paperView('rejected');
        const closed = { ...base, administrativeClosureReason: 'Form baru tidak dikirim', eform: { ...base.eform!, hasCredentials: true } };
        expect(as({ ...closed, accessKept: true }, 'REQUESTER')).toMatchObject({ title: 'Ditutup tanpa form ber-TTD baru', more: [{ act: 'showCred' }] });
        expect(as({ ...closed, accessKept: true }, 'REQUESTER').sub).not.toMatch(/Tidak ada akses/);
        expect(as(closed, 'REQUESTER')).toMatchObject({ title: 'Ditutup tanpa pemberian akses', more: [] });
        expect(as({ ...paperView('upload'), grantedBy: { name: 'Raka', at: '2026-12-01' } }, 'ICT').more.map((m) => m.label)).toContain('Tutup tanpa form baru');
    });

    it('a request withdrawn after an access was given says that access still works, with its login one click away', () => {
        const ended = (endDate: string | null, hasCredentials = true) => { const v = eform({ phase: 'rejected', accessKept: true }, 'VPN', endDate); return { ...v, eform: { ...v.eform!, hasCredentials } }; };
        for (const role of ['REQUESTER', 'ICT'] as const) {
            expect(as(ended('2099-12-31'), role)).toMatchObject({ title: 'Permintaan dibatalkan, akses tetap aktif sampai 31 Desember 2099', second: { act: 'showCred', label: 'Lihat kredensial' } });
        }
        expect(as(ended('2020-01-31'), 'REQUESTER').title).toBe('Permintaan dibatalkan, akses sudah berakhir 31 Januari 2020');
        expect(as(ended(null), 'REQUESTER').title).toBe('Permintaan dibatalkan, akses tetap aktif');
        expect(as(ended('2099-12-31'), 'APPROVER').second).toBeUndefined();
        expect(as(ended('2099-12-31', false), 'ICT').second).toBeUndefined();
    });

    it('ICT on unstarted CONFIRMED install gets resolveWithoutRequester in more menu', () => {
        const confirmed = as(view({ phase: 'install', hardware: hw(schedule({ chosen: 0, status: 'CONFIRMED', technicianId: 'tech-1' })) }), 'ICT');
        expect(confirmed.more.map((m) => m.act)).toContain('resolveWithoutRequester');
        const running = as(view({ phase: 'install', hardware: hw(schedule({ chosen: 0, status: 'IN_PROGRESS', technicianId: 'tech-1' })) }), 'ICT');
        expect(running.more.map((m) => m.act)).not.toContain('resolveWithoutRequester');
    });
});

describe('nextStep: "Lihat kredensial"', () => {
    const offers = (v: RequestFlowView, role: ViewerRoleInFlow) => {
        const step = as(v, role);
        return [step.primary, step.second, ...step.more].some((a) => a?.act === 'showCred');
    };

    it.each(['confirm', 'done'] as const)('%s: ICT and the requester get it; approvers and observers do not', (phase) => {
        expect(offers(eform({ phase }), 'ICT')).toBe(true);
        expect(offers(eform({ phase }), 'REQUESTER')).toBe(true);
        for (const role of ['APPROVER', 'APPROVER_CURRENT', 'OBSERVER'] as const) expect(offers(eform({ phase }), role)).toBe(false);
    });

    it('is hidden without stored credentials, and on a hardware ticket', () => {
        const base = eform({ phase: 'done' });
        expect(offers({ ...base, eform: { ...base.eform!, hasCredentials: false } }, 'ICT')).toBe(false);
        expect(offers(view({ phase: 'done' }), 'ICT')).toBe(false);
    });
});

describe('nextStep: a resolved e-form and what can follow', () => {
    const resolved = { autoCloseAt: '2026-12-24T08:30:00Z' };
    const upload = (status: 'STALE' | 'VALIDATED') => {
        const base = eform({ phase: 'upload' });
        return { ...base, eform: { ...base.eform!, approvalMode: 'PAPER_UPLOAD' as const, signedUploads: [{ id: 'u', version: 1, status, revisionReason: 'Periode akses diubah', uploadedById: 'r', reviewedById: null, reviewedAt: null, createdAt: '2026-12-23T07:20:00Z', files: [] }] } };
    };
    const acts = (n: ReturnType<typeof nextStep>) => n.more.map((m) => m.act);

    it('requester: credentials and "Akses belum berfungsi" in reach, renewal kept in the detail', () => {
        const n = as(eform({ phase: 'done', resolved }), 'REQUESTER');
        expect(n).toMatchObject({ mine: false, title: 'Akses sudah aktif', primary: { act: 'showCred' }, second: { act: 'reportIssue', label: 'Akses belum berfungsi' } });
        expect(n.sub).toContain('24 Des');
        expect(acts(n)).toEqual(['renew']);
    });

    it('requester without credentials opens the final document; permanent access has nothing to renew', () => {
        const base = eform({ phase: 'done', resolved }, 'WEBSITE', null);
        const n = as({ ...base, eform: { ...base.eform!, hasCredentials: false } }, 'REQUESTER');
        expect(n.primary).toMatchObject({ act: 'tabDoc' });
        expect(n.more).toEqual([]);
    });

    it('after the ticket closed: renewal is the main button again and nothing can be reported', () => {
        const n = as(eform({ phase: 'done' }), 'REQUESTER');
        expect(n.primary).toMatchObject({ act: 'renew', label: 'Perpanjang akses' });
        expect([n.second?.act, ...acts(n)]).not.toContain('reportIssue');
    });

    it('ICT sees when it closes and may report for the requester; approvers only read', () => {
        const ict = as(eform({ phase: 'done', resolved }), 'ICT');
        expect(ict.title).toMatch(/^Akses diberikan, tiket tertutup otomatis Kam, 24 Des/);
        expect(acts(ict)).toEqual(['showCred', 'reportIssue']);
        const gm = as(eform({ phase: 'done', resolved }), 'APPROVER');
        expect(gm).toMatchObject({ title: 'Akses sudah diberikan', second: { act: 'tabDoc' }, more: [] });
    });

    it('a reported issue is ICT\'s turn; the requester sees it is being checked', () => {
        const v = eform({ phase: 'fulfill', accessIssue: { note: 'Password salah', byName: 'Rangga', at: '2026-12-23T08:38:00Z' } });
        expect(as(v, 'ICT')).toMatchObject({ mine: true, title: 'Akses belum berfungsi: Password salah', primary: { act: 'fulfill', label: 'Perbaiki akses' } });
        expect(as(v, 'REQUESTER').title).toContain('memeriksa akses Anda');
    });

    it('answers changed after the upload: the requester prints and uploads again', () => {
        expect(as(upload('STALE'), 'REQUESTER')).toMatchObject({
            mine: true, title: 'Isian berubah, upload form ber-TTD yang baru', sub: 'Periode akses diubah. Form yang lama tidak berlaku.',
            primary: { act: 'uploadSigned' }, second: { act: 'downloadForm', label: 'Unduh PDF' },
        });
        expect(as(upload('STALE'), 'REQUESTER').more).toContainEqual(expect.objectContaining({ act: 'printForm', label: 'Cetak form' }));
        expect(as(upload('STALE'), 'ICT').sub).toContain('Periode akses diubah');
    });
});

describe('nextStep: nobody had to sign', () => {
    it('ICT can give the access at once, without a word about a signed form', () => {
        const base = eform({ phase: 'fulfill' });
        const n = as({ ...base, eform: { ...base.eform!, approvalMode: 'PAPER_UPLOAD', needsSignedForm: false, signedUploads: [] } }, 'ICT');
        expect(n).toMatchObject({ mine: true, title: 'Permintaan siap diproses', primary: { act: 'fulfill' } });
        expect(n.second).toBeUndefined();
    });
});

describe('nextStep: delegated Synology NAS draft', () => {
    const draft = () => eform({ phase: 'draft', createdBy: { id: 'ops-1', fullName: 'Nadia Kusuma' } }, 'SYNOLOGY_NAS', null);

    it('requester sees their turn to examine, sign, and submit, and can cancel', () => {
        const n = as(draft(), 'REQUESTER');
        expect(n.mine).toBe(true);
        expect(n.title).toMatch(/periksa.*TTD.*kirim/i);
        expect(n.more.map((m) => m.act)).toContain('cancelReq');
    });

    it('ICT and creator observer wait without a submit button; only ICT can cancel', () => {
        const ict = as(draft(), 'ICT');
        expect(ict.mine).toBe(false);
        expect(ict.primary).toBeUndefined();
        expect(ict.title).toBe('Menunggu pemohon memeriksa, TTD, dan mengirim');
        expect(ict.more.map((m) => m.act)).toContain('cancelReq');

        const obs = as(draft(), 'OBSERVER');
        expect(obs.mine).toBe(false);
        expect(obs.primary).toBeUndefined();
        expect(obs.title).toBe('Menunggu pemohon memeriksa, TTD, dan mengirim');
        expect(obs.more.map((m) => m.act)).not.toContain('cancelReq');
    });
});
