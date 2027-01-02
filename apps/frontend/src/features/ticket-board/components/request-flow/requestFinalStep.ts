import { toast } from 'sonner';
import type { FlowPhase, RequestFlowView } from './flowTypes';
import { storedSources } from './formSources';

export const REQUEST_FLOW_FINAL_STEP_CODE = 'REQUEST_FLOW_FINAL_STEP_REQUIRED';
const HTTP_CONFLICT = 409;

const PHASE_NEXT_STEP_MESSAGES: Partial<Record<FlowPhase, string>> = {
    draft: 'Menunggu pemohon memeriksa, TTD, dan mengirim draf',
    review: 'Tinjau permintaan terlebih dahulu',
    upload: 'Menunggu form ber-TTD',
    appr_mgr: 'Menunggu persetujuan atasan',
    appr_gm: 'Menunggu persetujuan GM',
    procure: 'Catat pembelian barang terlebih dahulu',
    delivery: 'Tandai barang tiba',
    install: 'Selesaikan pemasangan di tahap akhir',
    fulfill: 'Selesaikan pemberian akses di tahap akhir',
    confirm: 'Menunggu konfirmasi pemohon',
    done: 'Permintaan sudah selesai',
    rejected: 'Permintaan sudah ditolak atau dibatalkan',
};

const FALLBACK_MESSAGE = 'Selesaikan langkah permintaan yang berjalan terlebih dahulu';
const ENDED_FLOW_PHASES: readonly string[] = ['done', 'rejected'];

export function isFinalStepPhase(phase?: string | null): boolean {
    return phase === 'install' || phase === 'fulfill';
}

/** Approval phases: ICT resolves them only with a signed form (chat attachment or scan) that records the open signatures. */
export function isApprovalPhase(phase?: string | null): boolean {
    return phase === 'appr_mgr' || phase === 'appr_gm';
}

/**
 * Phases where ICT can resolve via the final-step dialog (including requester-waiting stages without requester response).
 * An E-Form waiting on a signature resolves with the signed form; a hardware request still has procurement ahead.
 */
export function canResolveFromFlow(phase?: string | null, kind?: string | null): boolean {
    return phase === 'upload' || phase === 'schedule' || phase === 'install' || phase === 'fulfill' || (isApprovalPhase(phase) && kind !== 'HARDWARE');
}

const NO_PAPER_KIND = 'SYNOLOGY_NAS';

/**
 * Whether this e-form is finished with "Berikan akses" (its signed form becomes the final document). Not Synology NAS,
 * and not an older request that was signed entirely in the app: those have no paper form.
 */
export function grantsWithForm(view?: Pick<RequestFlowView, 'kind' | 'phase' | 'eform' | 'revisions'> | null): boolean {
    if (view?.kind !== 'EFORM' || !view.eform || view.eform.formType === NO_PAPER_KIND) return false;
    if (isApprovalPhase(view.phase)) return true;
    if (view.phase !== 'upload' && view.phase !== 'fulfill') return false;
    return view.eform.approvalMode === 'PAPER_UPLOAD' || storedSources(view).length > 0;
}

/** Whether resolving uses the exception: a Hardware handover without the requester's answer. */
export function isWithoutRequesterFlow(view?: Pick<RequestFlowView, 'phase' | 'hardware'> | null): boolean {
    if (!view) return false;
    if (view.phase === 'schedule') return true;
    return view.phase === 'install' && view.hardware?.schedule?.status === 'CONFIRMED';
}

/**
 * Phases where manual RESOLVED is blocked by the request flow (`running` or awaiting requester confirmation).
 * Ended phases (`done`, `rejected`) or missing phase allow the ordinary resolve path (`PATCH` then reply).
 */
export function isRequestFlowResolveBlocked(phase?: string | null): boolean {
    return Boolean(phase) && !ENDED_FLOW_PHASES.includes(phase!);
}

export function hasOfferedSlots(view?: Pick<RequestFlowView, 'hardware'> | null): boolean {
    const schedule = view?.hardware?.schedule;
    return Boolean(schedule && schedule.status === 'PROPOSED_AWAITING_USER' && schedule.chosen === null && schedule.slots.length > 0);
}

export function requestNextStepMessage(phase?: string | null, opts?: { slotsOffered?: boolean }): string {
    if (phase === 'schedule') {
        return opts?.slotsOffered ? 'Menunggu pemohon memilih jadwal' : 'Usulkan jadwal pemasangan dulu';
    }
    return (phase && PHASE_NEXT_STEP_MESSAGES[phase as FlowPhase]) || FALLBACK_MESSAGE;
}

export function headerResolveTooltip(
    phase: FlowPhase,
    opts?: { slotsOffered?: boolean; scheduleStatus?: string | null; kind?: string | null },
): string {
    if (phase === 'upload' || (isApprovalPhase(phase) && opts?.kind !== 'HARDWARE')) return 'Berikan akses dengan form ber-TTD';
    if (phase === 'schedule' || (phase === 'install' && opts?.scheduleStatus === 'CONFIRMED')) {
        return 'Selesaikan tanpa respons pemohon';
    }
    if (isFinalStepPhase(phase)) return 'Selesaikan permintaan lewat tahap akhir';
    return `Belum bisa diselesaikan: ${requestNextStepMessage(phase, opts)}`;
}

export interface FinalStepConflict {
    phase: string | null;
    slotsOffered?: boolean;
    message?: string;
}

export function parseFinalStepConflict(err: unknown): FinalStepConflict | null {
    const response = (err as { response?: { status?: number; data?: { code?: string; phase?: string | null; slotsOffered?: boolean; message?: string } } } | null | undefined)?.response;
    if (response?.status !== HTTP_CONFLICT || response.data?.code !== REQUEST_FLOW_FINAL_STEP_CODE) {
        return null;
    }
    return {
        phase: response.data.phase ?? null,
        slotsOffered: response.data.slotsOffered,
        message: response.data.message,
    };
}

/**
 * Handles a backend 409 `REQUEST_FLOW_FINAL_STEP_REQUIRED`: opens the final-step dialog when in
 * `install`/`fulfill`, or shows the phase-specific next-step guidance.
 */
export function handleFinalStepConflict(err: unknown, openFinalStep?: () => void): boolean {
    const conflict = parseFinalStepConflict(err);
    if (!conflict) return false;
    if (canResolveFromFlow(conflict.phase) && openFinalStep) {
        openFinalStep();
        return true;
    }
    const msg = conflict.phase
        ? requestNextStepMessage(conflict.phase, { slotsOffered: conflict.slotsOffered })
        : (conflict.message || FALLBACK_MESSAGE);
    toast.info(msg);
    return true;
}
