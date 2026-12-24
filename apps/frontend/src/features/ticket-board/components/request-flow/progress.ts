import { flowApprovalLabels } from './approvalLabels';
import { isAdministrativeClosure, type FlowPhase, type RequestFlowView } from './flowTypes';

export type SubState = 'done' | 'cur' | 'future' | 'skip' | 'no';
export interface SubStage { k: string; label: string; who: string; state: SubState; /** Signers ("Atasan: Nama · Jabatan") listed under the step. */ people?: string[] }
export interface Stage { name: string; subs: SubStage[]; state: 'done' | 'cur' | 'future' | 'no'; skipped: boolean }

/** The order phases happen in; a sub-step is done once the request is past it. */
const PHASE_ORDER: readonly FlowPhase[] = ['review', 'upload', 'appr_mgr', 'appr_gm', 'procure', 'delivery', 'schedule', 'install', 'fulfill', 'confirm', 'done'];

interface Blueprint { k: string; label: string; who: string; skip?: boolean; forceDone?: boolean; people?: string[] }

type Approval = NonNullable<RequestFlowView['approvals']>[number];

/** "Nama · Jabatan": the title is left out when the ticket has none. */
export const signerText = (row: Approval): string => [row.name, row.jobTitle?.trim()].filter(Boolean).join(' · ');

const signerLines = (view: RequestFlowView): string[] =>
    (view.approvals ?? []).filter((row) => row.name).map((row) => `${row.label}: ${signerText(row)}`);
interface StageBlueprint { name: string; subs: Blueprint[] }

function simpleUploadBlueprint(view: RequestFlowView): StageBlueprint[] {
    const latest = view.eform?.signedUploads?.[0];
    const hasRevision = latest?.status === 'REVISION_REQUESTED';
    const adminClosed = isAdministrativeClosure(view);
    const passedUpload = view.phase !== 'upload' && view.phase !== 'rejected';
    return [
        { name: 'Pengajuan', subs: [{ k: '_', label: 'Form terisi dibuat dari isian Anda', who: 'Pemohon', forceDone: true }] },
        {
            name: 'Form ber-TTD',
            subs: [{
                k: 'upload',
                label: adminClosed
                    ? 'Form ber-TTD belum diterima'
                    : hasRevision ? 'Perlu diunggah ulang' : passedUpload ? 'Form ber-TTD sudah diunggah' : 'Cetak, tanda tangan, lalu unggah',
                who: 'Pemohon',
                people: signerLines(view),
            }],
        },
        { name: 'Konfirmasi ICT', subs: [{ k: 'fulfill', label: adminClosed ? 'Penutupan administratif tanpa pemberian akses' : 'ICT memeriksa form dan memberi akses', who: 'Tim IT' }] },
        {
            name: 'Selesai',
            subs: [{
                k: 'done',
                label: adminClosed ? 'Tidak ada akses yang diberikan' : 'Akses aktif',
                who: adminClosed ? 'Tidak ada kredensial atau konfirmasi pemohon' : (view.eform?.hasCredentials ? 'Kredensial tersedia' : 'Tiket selesai'),
            }],
        },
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
    const outcome = view.kind === 'HARDWARE' ? 'Pemasangan selesai' : 'Akses aktif';
    return {
        name: 'Selesai',
        subs: [{
            k: 'confirm',
            label: done ? 'Permintaan selesai' : 'Konfirmasi pemohon',
            who: done ? outcome : 'Pemohon mengonfirmasi, atau tiket tertutup otomatis',
        }],
    };
}

function blueprint(view: RequestFlowView): StageBlueprint[] {
    if (view.kind === 'EFORM' && view.eform?.approvalMode === 'PAPER_UPLOAD') {
        return simpleUploadBlueprint(view);
    }
    const labels = flowApprovalLabels(view);
    const decided = view.route !== null;
    const head: StageBlueprint[] = [
        { name: 'Pengajuan', subs: [{ k: '_', label: 'Diajukan & ditandatangani', who: 'Pemohon', forceDone: true }] },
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
    return [...head, { name: 'Pemberian akses', subs: [{ k: 'fulfill', label: view.eform?.hasCredentials ? 'Kredensial diberikan' : 'Akses diaktifkan IT', who: 'Tim IT' }] }, ...tail];
}

function subState(view: RequestFlowView, sub: Blueprint): SubState {
    if (sub.forceDone) return 'done';
    if (sub.skip) return 'skip';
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
