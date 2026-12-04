import { labelsOfFlow } from '../domain/approver-labels';
import type { ApprovalReset } from './request-approval-reset';
import type { RequestFlowNotifier } from './request-flow-notifier';
import type { FlowContext } from './request-flow-reader';
import type { FlowActor } from './request-flow-review.service';

/** Shown before saving (client) and written in the chat after an edit that voided signatures. */
export const BOUGHT_GOODS_NOTE = 'Barang yang sudah dibeli atau tiba tidak berubah.';

/** The chat line saying the approval starts again; empty when nothing was signed. */
export function resetNote(ctx: FlowContext, reset: ApprovalReset): string {
    if (reset.voided.length === 0) return '';
    const labels = labelsOfFlow(ctx);
    const names = reset.voided.map((step) => labels.step[step]).join(' dan ');
    const back = reset.next ? ` Kembali ke ${labels.waiting[reset.next]}.` : ' Kembali ke tinjauan IT.';
    const goods = ctx.hardware ? ` ${BOUGHT_GOODS_NOTE}` : '';
    return `Tanda tangan ${names} tidak berlaku lagi; persetujuan diulang dari langkah pertama.${back}${goods}`;
}

/**
 * After an edit: approvers whose signature became void hear why, the approver now waited on is asked to sign the new
 * version, and an approver who had not signed yet hears the document changed. The editor is never told about their
 * own edit. Failures are logged by the notifier and never fail the edit.
 */
export async function notifyAfterEdit(
    notifier: Pick<RequestFlowNotifier, 'tellUser' | 'askApprover'>, ctx: FlowContext, actor: FlowActor, reason: string, reset: ApprovalReset,
): Promise<void> {
    const number = ctx.ticket.ticketNumber;
    const ids = { MANAGER: ctx.flow.managerId, GM: ctx.flow.gmId };
    for (const step of reset.voided) {
        const id = ids[step];
        // The approver asked again below gets that request instead of a second notice.
        const askedAgain = reset.next !== null && ids[reset.next] === id;
        if (!id || id === actor.userId || askedAgain) continue;
        await notifier.tellUser(ctx, id, 'Permintaan diubah, tanda tangan diulang',
            `${number}: ${actor.fullName} mengubah isian setelah Anda menandatangani. Tanda tangan Anda tidak berlaku lagi. ${reason}`);
    }
    if (reset.next) {
        const approverId = ids[reset.next];
        if (approverId) await notifier.askApprover(ctx, reset.next, approverId);
        return;
    }
    // Nothing was voided: whoever is waited on hears the document they will sign changed.
    if (reset.voided.length === 0 && ctx.step && ctx.approverId && ctx.approverId !== actor.userId) {
        await notifier.tellUser(ctx, ctx.approverId, 'Permintaan diubah sebelum Anda menandatangani', `${number}: ${actor.fullName} mengubah isian. ${reason}`);
    }
}
