import { createHash } from 'crypto';
import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { buildAppUrl } from '../../../shared/mail/app-url.util';
import { MailDispatchService } from '../../../shared/mail/mail-dispatch.service';
import { Notification, NotificationType } from '../../notifications/entities/notification.entity';
import { NotificationCenterService } from '../../notifications/notification-center.service';
import { ICT_ROLES } from '../../eform-request/eform-roles.constants';
import { User } from '../../users/entities/user.entity';
import { UserRole } from '../../users/enums/user-role.enum';
import type { ApprovalStep } from '../domain/approval-phase';
import { labelsOfFlow, usesVpnLabels } from '../domain/approver-labels';
import type { RequestKind } from '../domain/request-kind';
import { isVpn2027 } from '../domain/signer-policy';
import { assertMailAccepted, type EffectReceipts } from '../../ticketing/events/effect-receipts';
import type { FlowContext } from './request-flow-reader';

const MAIL_TEMPLATE = 'hardware-request-status';
const KIND_LABEL: Record<RequestKind, string> = { HARDWARE: 'permintaan hardware', EFORM: 'pengajuan akses' };
/** The same types the old pages used for "someone must approve" (no new enum values are added). */
const ASK_TYPE: Record<RequestKind, NotificationType> = {
    HARDWARE: NotificationType.HARDWARE_REQUEST_SUBMITTED,
    EFORM: NotificationType.EFORM_SUBMITTED,
};

const REMINDER_WINDOW_MS = 60 * 60 * 1000;

/** The same notice (recipient, kind, text, document version) always maps to the same id, so a retry cannot store or mail it twice. */
export function noticeId(ctx: FlowContext, userId: string, type: NotificationType, title: string, window = ''): string {
    const h = createHash('sha256').update([ctx.flow.id, ctx.flow.documentVersion, userId, type, title, window].join('|')).digest('hex');
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** In-app and email notices of the request flow. Failures are logged and never fail the step that caused them. */
@Injectable()
export class RequestFlowNotifier {
    private readonly logger = new Logger(RequestFlowNotifier.name);
    /** Clock for reminders; a test replaces it. */
    now: () => number = () => Date.now();

    constructor(
        private readonly notifications: NotificationCenterService,
        private readonly mail: MailDispatchService,
        @InjectRepository(User) private readonly users: Repository<User>,
    ) {}

    /** It is `userId`'s turn to sign `step` (or IT reminds them to). */
    async askApprover(ctx: FlowContext, step: ApprovalStep, userId: string, reminder = false): Promise<void> {
        const labels = labelsOfFlow(ctx);
        // Legacy VPN keeps its old title; VPN_2027 and other kinds name the step ("Persetujuan Kadep Diperlukan").
        const vpn = usesVpnLabels({ kind: ctx.kind, formType: ctx.eform?.formType });
        const stepTitle = vpn && !isVpn2027(ctx.flow) ? (step === 'GM' ? 'GM ' : '') : `${labels.step[step]} `;
        const title = `${reminder ? 'Pengingat: ' : ''}Persetujuan ${stepTitle}Diperlukan`;
        const message = `${ctx.requesterName} mengajukan ${KIND_LABEL[ctx.kind]} (${ctx.ticket.ticketNumber}) yang menunggu tanda tangan ${labels.step[step]}.`;
        // A reminder is meant to be repeated: it counts as a new notice once per hour, while a retry inside the hour is still one.
        const window = reminder ? String(Math.floor(this.now() / REMINDER_WINDOW_MS)) : '';
        await this.send(userId, ASK_TYPE[ctx.kind], title, message, ctx, window);
    }

    /** Notifies the target requester in-app when Admin/OPS Support filed an E-Form on their behalf (receipt email comes from TicketNotificationListener). */
    async tellCreatedOnBehalf(params: {
        ticketId: string;
        ticketNumber: string;
        title: string;
        requesterId: string;
        requesterRole: UserRole;
        creatorName: string;
        needsSignedForm: boolean;
    }): Promise<void> {
        const nextHint = params.needsSignedForm
            ? 'Silakan periksa, unduh/cetak, tanda tangani, lalu unggah form ber-TTD.'
            : 'Permintaan diteruskan ke tim ICT.';
        const id = createHash('sha256')
            .update(['created-on-behalf', params.ticketId, params.requesterId].join('|'))
            .digest('hex');
        const notifId = `${id.slice(0, 8)}-${id.slice(8, 12)}-4${id.slice(13, 16)}-a${id.slice(17, 20)}-${id.slice(20, 32)}`;
        try {
            await this.notifications.send({
                id: notifId,
                userId: params.requesterId,
                type: NotificationType.TICKET_UPDATED,
                title: 'E-Form dibuatkan untuk Anda',
                message: `${params.creatorName} membuat ${params.title} (${params.ticketNumber}) untuk Anda. ${nextHint}`,
                ticketId: params.ticketId,
                referenceId: `delegated_${params.ticketId}`,
                link: params.requesterRole === UserRole.USER ? `/client/tickets/${params.ticketId}` : `/tickets/${params.ticketId}`,
            });
        } catch (err: any) {
            this.logger.warn(`In-app delegated-create notice for ticket ${params.ticketId} failed: ${err?.message ?? err}`);
        }
    }

    /** The requester hears of a step that concerns them (returned to IT, approved). */
    async tellRequester(ctx: FlowContext, title: string, message: string): Promise<void> {
        await this.send(ctx.requesterId, NotificationType.TICKET_UPDATED, title, message, ctx);
    }

    /** ICT changed a signed Synology NAS request: its requester has to check and sign it again. */
    async tellDraftNeedsSignature(ctx: FlowContext, editorName: string, reason: string): Promise<void> {
        await this.tellRequester(ctx, 'Periksa dan tanda tangani ulang', `${ctx.ticket.ticketNumber}: ${editorName} mengubah isian E-Form Synology NAS setelah Anda tanda tangani. Periksa isian terbaru, lalu tanda tangani dan kirim lagi. ${reason}`);
        this.refreshActionItems(ctx);
    }

    /** The requester's "needs your action" list changed (a draft appeared, or is gone). */
    refreshActionItems(ctx: FlowContext): void {
        this.notifications.emitActionItemsRefresh?.(ctx.requesterId, 'EFORM', ctx.eform?.id ?? '');
    }

    /** Any other person in the flow (IT, when a request comes back). */
    async tellUser(ctx: FlowContext, userId: string, title: string, message: string): Promise<void> {
        await this.send(userId, NotificationType.TICKET_UPDATED, title, message, ctx);
    }

    /** Notifies the target requester (in-app, email, action center) when ICT prepares a delegated Synology NAS draft. */
    async tellNasDraftReady(params: {
        ticketId: string;
        ticketNumber: string;
        eformRequestId: string;
        requesterId: string;
        requesterRole: UserRole;
        creatorName: string;
    }): Promise<void> {
        const title = 'Draf Synology NAS menunggu Anda';
        const message = `${params.creatorName} menyiapkan draf E-Form Synology NAS (${params.ticketNumber}) untuk Anda. Silakan periksa isian, setujui syarat, tanda tangani, lalu kirim.`;
        const link = params.requesterRole === UserRole.USER ? `/client/tickets/${params.ticketId}` : `/tickets/${params.ticketId}`;
        const h = createHash('sha256').update(['nas-draft-ready', params.ticketId, params.requesterId].join('|')).digest('hex');
        const notifId = `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
        try {
            await this.notifications.send({
                id: notifId,
                userId: params.requesterId,
                type: NotificationType.TICKET_UPDATED,
                title,
                message,
                ticketId: params.ticketId,
                referenceId: `nas_draft_${params.ticketId}`,
                link,
            });
        } catch (err: any) {
            this.logger.warn(`In-app NAS draft notice for ticket ${params.ticketId} failed: ${err?.message ?? err}`);
        }
        try {
            this.notifications.emitActionItemsRefresh?.(params.requesterId, 'EFORM', params.eformRequestId);
        } catch (err: any) {
            this.logger.warn(`Action-items refresh for NAS draft ${params.eformRequestId} failed: ${err?.message ?? err}`);
        }
        try {
            const user = await this.users.findOne({ where: { id: params.requesterId }, select: ['id', 'email'] });
            if (!user?.email) return;
            await this.mail.send({
                to: user.email,
                subject: `${title} - ${params.ticketNumber}`,
                template: MAIL_TEMPLATE,
                context: { requestNumber: params.ticketNumber, title, status: params.ticketNumber, message, link: buildAppUrl(link) },
            });
        } catch (err: any) {
            this.logger.warn(`Email for NAS draft ${params.ticketId} failed: ${err?.message ?? err}`);
        }
    }

    /** Notifies the assignee (or site ICT pool when unassigned) once the requester signed & submitted a NAS draft. */
    async tellIctOnNasSubmitted(ctx: FlowContext, requesterId: string, receipts?: EffectReceipts): Promise<void> {
        await this.tellIct(
            ctx,
            requesterId,
            'Pengajuan Synology NAS dikirim pemohon',
            `${ctx.requesterName} telah memeriksa, menandatangani, dan mengirim pengajuan Synology NAS (${ctx.ticket.ticketNumber}). Silakan ditinjau.`,
            'nas-submitted',
            receipts,
        );
    }

    /** Notifies the ticket's assignee (or site ICT pool when unassigned) that the signed E-Form was uploaded/re-uploaded. */
    async tellIctOnUpload(ctx: FlowContext, actorUserId: string, version: number, isReupload: boolean): Promise<void> {
        const title = isReupload ? 'Form ber-TTD diunggah ulang' : 'Form ber-TTD diunggah';
        const message = `${ctx.requesterName} mengunggah ${isReupload ? `ulang (v${version}) ` : ''}form ber-TTD untuk ${ctx.ticket.ticketNumber}. Silakan periksa dan konfirmasi.`;
        await this.tellIct(ctx, actorUserId, title, message, `upload-v${version}`);
    }

    /** The requester reported that the access IT gave does not work. */
    async tellIctOnIssue(ctx: FlowContext, actorUserId: string, note: string): Promise<void> {
        await this.tellIct(ctx, actorUserId, 'Akses belum berfungsi', `${ctx.ticket.ticketNumber} (${ctx.requesterName}): ${note}`, 'access-issue');
    }

    /** The ticket's assignee, or every site ICT when nobody holds it. */
    private async tellIct(ctx: FlowContext, actorUserId: string, title: string, message: string, window: string, receipts?: EffectReceipts): Promise<void> {
        if (ctx.ticket.assignedToId) {
            if (ctx.ticket.assignedToId !== actorUserId) {
                await this.send(ctx.ticket.assignedToId, NotificationType.TICKET_UPDATED, title, message, ctx, window, receipts);
            }
            return;
        }
        try {
            const staff = await this.notifications.findStaffAtSite(ICT_ROLES, ctx.ticket.siteId ?? null, [actorUserId]);
            for (const u of staff) {
                await this.send(u.id, NotificationType.TICKET_UPDATED, title, message, ctx, window, receipts);
            }
        } catch (err: any) {
            if (receipts) throw err;
            this.logger.warn(`Failed notifying ICT pool for ${ctx.ticket.id}: ${err?.message ?? err}`);
        }
    }

    private async send(userId: string, type: NotificationType, title: string, message: string, ctx: FlowContext, window = '', receipts?: EffectReceipts): Promise<void> {
        const link = `/tickets/${ctx.ticket.id}`;
        const id = noticeId(ctx, userId, type, title, window);
        const notice = () => this.notifications.send({
            id, userId, type, title, message, ticketId: ctx.ticket.id, referenceId: `${ctx.flow.id}_${ctx.flow.documentVersion}_${type}${window ? `_${window}` : ''}`, link,
        });
        const email = async () => {
            const user = await this.users.findOne({ where: { id: userId }, select: ['id', 'email'] });
            if (!user?.email) return undefined;
            return this.mail.send({
                to: user.email,
                subject: `${title} - ${ctx.ticket.ticketNumber}`,
                template: MAIL_TEMPLATE,
                context: { requestNumber: ctx.number || ctx.ticket.ticketNumber, title, status: ctx.ticket.ticketNumber, message, link: buildAppUrl(link) },
            });
        };
        if (receipts) {
            // The notice has its own id, so sending it again changes nothing; the mail is tried until it is accepted.
            await receipts.once(`${window}/notice:${userId}`, notice);
            await receipts.once(`${window}/mail:${userId}`, async () => assertMailAccepted(await email()));
            return;
        }
        let repeat = false;
        try {
            repeat = await this.users.manager.exists(Notification, { where: { id } });
            if (!repeat) await notice();
        } catch (err: any) {
            this.logger.error(`In-app notice for ticket ${ctx.ticket.id} failed: ${err?.message ?? err}`);
        }
        if (repeat) return;
        try {
            await email();
        } catch (err: any) {
            this.logger.warn(`Email for ticket ${ctx.ticket.id} failed: ${err?.message ?? err}`);
        }
    }
}
