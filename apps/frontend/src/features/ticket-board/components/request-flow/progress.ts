import { flowApprovalLabels } from './approvalLabels';
import { isAdministrativeClosure, latestSignedForm, needsNoSignedForm, type FlowPhase, type RequestFlowView } from './flowTypes';

export type SubState = 'done' | 'cur' | 'future' | 'skip' | 'no';
export interface SubStage { k: string; label: string; who: string; state: SubState; /** Signers ("Atasan: Nama · Jabatan") listed under the step. */ people?: string[] }
export interface Stage { name: string; subs: SubStage[]; state: 'done' | 'cur' | 'future' | 'no'; skipped: boolean }

const stamp = new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const nameAndTime = (who: { name: string; at: string }): string => [who.name, stamp.format(new Date(who.at))].filter(Boolean).join(', ');

/** The closing step while the ticket is RESOLVED: the access works, the ticket has not closed yet. */
const RESOLVED_STEP = 'resolved';

/** The order phases happen in; a sub-step is done once the request is past it. */
const PHASE_ORDER: readonly FlowPhase[] = ['draft', 'review', 'upload', 'appr_mgr', 'appr_gm', 'procure', 'delivery', 'schedule', 'install', 'fulfill', 'confirm', 'done'];

interface Blueprint { k: string; label: string; who: string; skip?: boolean; forceDone?: boolean; people?: string[] }

type Approval = NonNullable<RequestFlowView['approvals']>[number];

/** "Nama · Jabatan": the title is left out when the ticket has none. */
export const signerText = (row: Approval): string => [row.name, row.jobTitle?.trim()].filter(Boolean).join(' · ');

const signerLines = (view: RequestFlowView): string[] =>
    (view.approvals ?? []).filter((row) => row.name).map((row) => `${row.label}: ${signerText(row)}`);
interface StageBlueprint { name: string; subs: Blueprint[] }

/** ICT gives the access; shows who did, or what the requester reported about it. */
function grantStage(view: RequestFlowView): StageBlueprint {
    const { accessIssue: issue, grantedBy } = view;
    return {
        name: 'Pemberian akses',
        subs: [issue
            ? { k: 'fulfill', label: 'Pemohon melaporkan akses belum berfungsi', who: nameAndTime({ name: issue.byName, at: issue.at }) }
            : { k: 'fulfill', label: needsNoSignedForm(view) ? 'ICT memeriksa permintaan dan memberi akses' : 'ICT memeriksa form dan memberi akses', who: grantedBy ? nameAndTime(grantedBy) : 'Tim IT' }],
    };
}

/** The last step of an e-form: RESOLVED with its closing time, then closed. */
function accessClosingStage(view: RequestFlowView): StageBlueprint {
    if (view.resolved) {
        const at = view.resolved.autoCloseAt;
        return { name: 'Selesai', subs: [{ k: RESOLVED_STEP, label: 'Resolved', who: at ? `Tertutup otomatis ${stamp.format(new Date(at))}` : 'Akses aktif' }] };
    }
    if (view.phase === 'rejected' && view.accessKept) return { name: 'Selesai', subs: [{ k: 'done', label: 'Akses sebelumnya tidak berubah', who: 'Permintaan tidak dilanjutkan' }] };
    if (view.phase === 'rejected') return { name: 'Selesai', subs: [{ k: 'done', label: 'Tidak ada akses yang diberikan', who: 'Permintaan tidak dilanjutkan' }] };
    return { name: 'Selesai', subs: [{ k: 'done', label: 'Akses aktif', who: 'Tiket ditutup' }] };
}

function simpleUploadBlueprint(view: RequestFlowView): StageBlueprint[] {
    const latest = latestSignedForm(view);
    const mustRedo = latest?.status === 'REVISION_REQUESTED' || latest?.status === 'STALE';
    const adminClosed = isAdministrativeClosure(view);
    const passedUpload = view.phase !== 'upload' && view.phase !== 'rejected';
    return [
        { name: 'Pengajuan', subs: [{ k: '_', label: 'Form dibuat dari isian', who: 'Pemohon', forceDone: true }] },
        ...(needsNoSignedForm(view) ? [] : [{
            name: 'Form ber-TTD',
            subs: [{
                k: 'upload',
                label: adminClosed
                    ? 'Form ber-TTD belum diterima'
                    : mustRedo ? 'Perlu diupload ulang' : passedUpload ? 'Form ber-TTD sudah diupload' : 'TTD digital atau kertas, lalu upload',
                who: 'Pemohon',
                people: signerLines(view),
            }],
        }]),
        ...(adminClosed ? [
            { name: 'Pemberian akses', subs: [{ k: 'fulfill', label: view.accessKept ? 'Akses sudah pernah diberikan' : 'Penutupan administratif tanpa pemberian akses', who: view.accessKept && view.grantedBy ? nameAndTime(view.grantedBy) : 'Tim IT' }] },
            { name: 'Selesai', subs: [view.accessKept
                ? { k: 'done', label: 'Akses sebelumnya tidak berubah', who: 'Ditutup tanpa form ber-TTD baru' }
                : { k: 'done', label: 'Tidak ada akses yang diberikan', who: 'Tidak ada kredensial atau konfirmasi pemohon' }] },
        ] : [grantStage(view), accessClosingStage(view)]),
    ];
}

/** The signer's name and title once the ticket knows them, else just the role label. */
function approverWho(view: RequestFlowView, role: Approval['role'], fallback: string): string {
    const row = view.approvals?.find((r) => r.role === role);
    return row?.name ? signerText(row) : fallback;
}

/** The last step. IT can finish a ticket without the requester, and an unanswered one closes by itself. */
function closingStage(view: RequestFlowView): StageBlueprint {
    const done = view.phase === 'done';
    return {
        name: 'Selesai',
        subs: [{
            k: 'confirm',
            label: done ? 'Permintaan selesai' : 'Konfirmasi pemohon',
            who: done ? 'Pemasangan selesai' : 'Pemohon mengonfirmasi, atau tiket tertutup otomatis',
        }],
    };
}

function blueprint(view: RequestFlowView): StageBlueprint[] {
    if (view.kind === 'EFORM' && view.eform?.approvalMode === 'PAPER_UPLOAD') {
        return simpleUploadBlueprint(view);
    }
    const labels = flowApprovalLabels(view);
    const decided = view.route !== null;
    const isNasDraft = view.phase === 'draft' && view.eform?.formType === 'SYNOLOGY_NAS';
    const head: StageBlueprint[] = [
        {
            name: 'Pengajuan',
            subs: isNasDraft
                ? [{ k: 'draft', label: 'Pemeriksaan & TTD pemohon', who: view.createdBy?.fullName ? `Draf disiapkan ${view.createdBy.fullName}` : 'Menunggu pemohon' }]
                : [{ k: '_', label: 'Diajukan & ditandatangani', who: 'Pemohon', forceDone: true }],
        },
        {
            name: 'Review & persetujuan',
            subs: [
                { k: 'review', label: 'Review IT', who: 'IT meninjau & memilih alur persetujuan' },
                { k: 'appr_mgr', label: `Tanda tangan ${labels.manager}`, who: approverWho(view, 'MANAGER', labels.manager), skip: decided && view.route === 'NONE' },
                { k: 'appr_gm', label: `Tanda tangan ${labels.gm}`, who: approverWho(view, 'GM', labels.gm), skip: decided && view.route !== 'MANAGER_GM' },
            ],
        },
    ];
    const tail: StageBlueprint[] = [closingStage(view)];
    if (view.kind === 'HARDWARE') {
        const stock = view.hardwareSource === 'IT_STOCK';
        const schedule = view.hardware?.schedule ?? null;
        return [
            ...head,
            {
                name: stock ? 'Barang (dari stok IT)' : 'Pengadaan barang',
                subs: [
                    { k: 'procure', label: 'Keputusan pengadaan', who: 'Vendor, biaya & item disetujui', skip: stock },
                    { k: 'delivery', label: 'Barang tiba', who: 'Diterima gudang IT', skip: stock },
                ],
            },
            {
                name: 'Pemasangan',
                subs: stock && view.hardware?.directHandover
                    ? [{ k: 'confirm', label: 'Pemasangan', who: 'Diserahkan langsung (tanpa jadwal)', forceDone: true }]
                    : [
                        { k: 'schedule', label: 'Jadwal disepakati', who: schedule ? 'Pemohon memilih dari usulan IT' : 'IT mengusulkan jadwal' },
                        { k: 'install', label: 'Instalasi', who: schedule?.technicianName ?? 'Teknisi IT' },
                    ],
            },
            ...tail,
        ];
    }
    // Waiting for the requester is a step of its own only while the request really waits (`confirm`).
    return [...head, grantStage(view), view.phase === 'confirm' ? closingStage(view) : accessClosingStage(view)];
}

function subState(view: RequestFlowView, sub: Blueprint): SubState {
    if (sub.forceDone) return 'done';
    if (sub.skip) return 'skip';
    if (sub.k === RESOLVED_STEP) return 'cur';
    if (view.phase === 'done') return 'done';
    // A rejected request stopped where it was; it no longer has a phase of its own to compare with.
    if (view.phase === 'rejected') return 'no';
    const a = PHASE_ORDER.indexOf(sub.k as FlowPhase);
    const b = PHASE_ORDER.indexOf(view.phase);
    if (a < b) return 'done';
    return a === b ? 'cur' : 'future';
}

/** The big numbered stages of the progress card, each with its sub-steps; `curIdx` is the stage being worked on. */
export function stageInfo(view: RequestFlowView): { stages: Stage[]; curIdx: number } {
    const stages = blueprint(view).map((bp): Stage => {
        const subs = bp.subs.map((s) => ({ k: s.k, label: s.label, who: s.who, state: subState(view, s), ...(s.people?.length ? { people: s.people } : {}) }));
        const live = subs.filter((s) => s.state !== 'skip');
        let state: Stage['state'] = 'future';
        if (live.some((s) => s.state === 'no')) state = 'no';
        else if (live.some((s) => s.state === 'cur')) state = 'cur';
        else if (live.every((s) => s.state === 'done')) state = 'done';
        return { name: bp.name, subs, state, skipped: live.length === 0 };
    });
    const idx = stages.findIndex((s) => s.state === 'cur' || s.state === 'no');
    return { stages, curIdx: idx < 0 ? stages.length - 1 : idx };
}
