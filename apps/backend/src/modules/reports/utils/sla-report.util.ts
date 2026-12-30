import {
    businessMinutesBetween,
    type BusinessSchedule,
} from '../../sla-config/business-hours.calc';
import { WORK_MINUTES_PER_DAY } from '../../sla-config/sla-defaults';
import { TicketType } from '../../ticketing/entities/ticket.entity';
import { TicketCancelReasonCode, formatCancelReason } from '../../ticketing/ticket-cancel.constants';
import { isNonSlaTicketType } from '../../ticketing/utils/non-sla-ticket.util';
import {
    evaluateTicketFirstResponse,
    evaluateTicketSla,
    metricRate,
    type SlaEvaluatableTicket,
} from './report-metrics.util';

const WIB = 'Asia/Jakarta';
const WIB_DATE_TIME_FMT = new Intl.DateTimeFormat('en-GB', {
    timeZone: WIB, day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});
const WIB_TIME_FMT = new Intl.DateTimeFormat('en-GB', {
    timeZone: WIB, hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});

export const PRIORITY_REPORT_ORDER = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'] as const;
export const PRIORITY_REPORT_LABELS: Record<string, string> = {
    CRITICAL: 'Blocker',
    HIGH: 'Urgent',
    MEDIUM: 'Normal',
    LOW: 'Low',
    HARDWARE_INSTALLATION: 'Hardware',
};

/** True whether IT gave the access or resolved the ticket by hand. */
const EFORM_NOTE_IN_REPORT = 'Selesai (catatan ada di tiket)';

export interface TicketReportInput extends SlaEvaluatableTicket {
    id: string;
    ticketNumber?: string | null;
    title?: string;
    priority: string;
    category?: string | null;
    criticalReason?: string | null;
    resolutionNote?: string | null;
    ticketType?: string | null;
    vendorNote?: string | null;
    cancelReasonCode?: TicketCancelReasonCode | null;
    cancelReason?: string | null;
    totalWaitingVendorMinutes?: number | null;
    updatedAt?: Date | string | null;
    user?: { fullName?: string | null } | null;
    assignedTo?: { fullName?: string | null } | null;
}

export interface CancelActorMeta { name?: string | null; at?: Date | string | null }

export interface SlaStatusPresentation {
    label: string;
    tone: 'met' | 'breached' | 'running' | 'excluded';
}

export interface SlaConfigSummaryInput {
    priority: string;
    responseTimeMinutes: number;
    resolutionTimeMinutes: number;
    businessHoursOnly?: boolean;
}

export interface PrioritySlaSummaryRow {
    priority: string;
    label: string;
    evaluated: number;
    met: number;
    breached: number;
    complianceRate: number | null;
    firstResponseEvaluated: number;
    firstResponseMet: number;
    firstResponseRate: number | null;
}

export interface BreachedTicketHighlight {
    ticketNumber: string;
    priority: string;
    priorityLabel: string;
    picName: string;
    overdueLabel: string;
    note: string;
}

export interface CancelledTicketHighlight {
    ticketNumber: string;
    priorityLabel: string;
    actorName: string;
    reasonText: string;
}

const isNonSlaRow = (ticket: TicketReportInput): boolean =>
    isNonSlaTicketType({
        ticketType: (ticket.ticketType ?? undefined) as TicketType | undefined,
        requestKind: ticket.requestKind,
        isNonSla: ticket.isNonSla,
    });

export const priorityReportLabel = (priority: string): string =>
    PRIORITY_REPORT_LABELS[priority] ?? priority;

/** Formats a timestamp as `dd Mmm yyyy HH:mm:ss WIB` in Asia/Jakarta. */
export function fmtWibTimestamp(value?: Date | string | null): string {
    if (!value) return '—';
    const d = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(d.getTime())) return '—';
    return `${WIB_DATE_TIME_FMT.format(d).replace(',', '')} WIB`;
}

/** Formats resolvedAt as `dd Mmm yyyy HH:mm:ss` (empty string when unresolved). */
export function fmtResolvedTimestamp(value?: Date | string | null): string {
    if (!value) return '';
    const d = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(d.getTime())) return '';
    return WIB_DATE_TIME_FMT.format(d).replace(',', '');
}

/** Formats duration in working minutes/hours concisely (`4 jam`, `2,5 jam kerja`, `1,5 HK`). */
export function fmtWorkingDurationMinutes(minutes: number, includeUnit = true): string {
    const abs = Math.max(0, Math.round(minutes));
    if (abs < 60) return includeUnit ? `${abs} mnt kerja` : `${abs} mnt`;
    const hours = Math.round((abs / 60) * 10) / 10;
    const text = Number.isInteger(hours) ? String(hours) : hours.toLocaleString('id-ID', { maximumFractionDigits: 1 });
    return includeUnit ? `${text} jam kerja` : `${text} jam`;
}

/** Formats config duration as `2 HK (1080 mnt)` / `4 jam (240 mnt)`. */
export function fmtSlaTargetDuration(minutes: number, dayMinutes = WORK_MINUTES_PER_DAY): string {
    if (minutes > 0 && minutes % dayMinutes === 0) {
        return `${minutes / dayMinutes} hari kerja`;
    }
    if (minutes >= 60 && minutes % 60 === 0) {
        return `${minutes / 60} jam kerja`;
    }
    return `${minutes} menit`;
}

export function formatVendorPauseHours(totalWaitingVendorMinutes?: number | null): string {
    const mins = Number(totalWaitingVendorMinutes) || 0;
    if (mins <= 0) return '—';
    const hours = Math.round((mins / 60) * 10) / 10;
    const formatted = Number.isInteger(hours) ? String(hours) : hours.toLocaleString('id-ID', { maximumFractionDigits: 1 });
    return `${formatted} jam kerja`;
}

export function describeTicketSlaStatus(
    ticket: TicketReportInput,
    options: { asOf: Date; schedule: BusinessSchedule; isNonSla?: boolean; businessHoursOnly?: boolean },
): SlaStatusPresentation {
    const nonSla = options.isNonSla ?? isNonSlaRow(ticket);
    if (nonSla || ticket.status === 'CANCELLED' || !ticket.slaTarget) {
        return { label: 'Tidak dinilai', tone: 'excluded' };
    }

    const evaluated = evaluateTicketSla(ticket, { asOf: options.asOf, isNonSla: nonSla });
    const slaTarget = new Date(ticket.slaTarget);
    const useBizHours = options.businessHoursOnly !== false;
    const diffMins = (from: Date, to: Date): number =>
        useBizHours ? businessMinutesBetween(from, to, options.schedule) : Math.max(0, Math.round((to.getTime() - from.getTime()) / 60_000));

    if (evaluated === 1) {
        return { label: 'Memenuhi SLA', tone: 'met' };
    }

    if (evaluated === 0) {
        const end = ticket.resolvedAt && ['RESOLVED', 'CLOSED'].includes(ticket.status)
            ? new Date(ticket.resolvedAt)
            : ticket.status === 'WAITING_VENDOR' && (ticket.lastPausedAt || ticket.waitingVendorAt)
                ? new Date(ticket.lastPausedAt ?? ticket.waitingVendorAt!)
                : options.asOf;
        const overdueMins = diffMins(slaTarget, end);
        const suffix = overdueMins > 0 ? ` (+${fmtWorkingDurationMinutes(overdueMins)})` : '';
        return { label: `Melewati SLA${suffix}`, tone: 'breached' };
    }

    const clockNow = ticket.status === 'WAITING_VENDOR' && (ticket.lastPausedAt || ticket.waitingVendorAt)
        ? new Date(ticket.lastPausedAt ?? ticket.waitingVendorAt!)
        : options.asOf;
    const remainingMins = diffMins(clockNow, slaTarget);
    return { label: `Berjalan (sisa ${fmtWorkingDurationMinutes(remainingMins)})`, tone: 'running' };
}

export function formatTicketKeterangan(ticket: TicketReportInput, cancelActor?: CancelActorMeta): string {
    let base = '';
    if (ticket.status === 'CANCELLED') {
        const reason = ticket.cancelReasonCode
            ? formatCancelReason(ticket.cancelReasonCode, ticket.cancelReason)
            : (ticket.cancelReason?.trim() || 'Dibatalkan');
        const actor = cancelActor?.name?.trim() || ticket.assignedTo?.fullName || ticket.user?.fullName || 'Sistem';
        const when = cancelActor?.at ?? ticket.updatedAt;
        const whenText = when ? ` · ${fmtWibTimestamp(when)}` : '';
        base = `CANCELLED: ${reason} · oleh ${actor}${whenText}`;
    } else if (ticket.status === 'WAITING_VENDOR') {
        const note = ticket.vendorNote?.trim() || '-';
        const since = ticket.waitingVendorAt ? ` · sejak ${fmtWibTimestamp(ticket.waitingVendorAt)}` : '';
        base = `Vendor: ${note}${since}`;
    } else if (ticket.status === 'RESOLVED' || ticket.status === 'CLOSED') {
        const note = ticket.resolutionNote?.trim();
        // On an e-form it is ICT's note to the requester; reports also go to managers.
        base = (note && ticket.ticketType === TicketType.EFORM_REQUEST ? EFORM_NOTE_IN_REPORT : note) || '(tidak ada catatan)';
    }

    if (ticket.priority === 'CRITICAL' && ticket.criticalReason?.trim()) {
        const justification = `Justifikasi: ${ticket.criticalReason.trim()}.`;
        return base ? `${justification} ${base}` : justification;
    }

    return base || '—';
}

export function summarizePrioritySla(
    tickets: readonly TicketReportInput[],
    options: { asOf: Date; nonSlaIds?: ReadonlySet<string> },
): { rows: PrioritySlaSummaryRow[]; totals: PrioritySlaSummaryRow } {
    const byPriority = new Map<string, PrioritySlaSummaryRow>(
        PRIORITY_REPORT_ORDER.map((p) => [p, {
            priority: p,
            label: priorityReportLabel(p),
            evaluated: 0,
            met: 0,
            breached: 0,
            complianceRate: null,
            firstResponseEvaluated: 0,
            firstResponseMet: 0,
            firstResponseRate: null,
        }]),
    );

    for (const ticket of tickets) {
        const row = byPriority.get(ticket.priority);
        if (!row) continue;
        const isNonSla = Boolean(options.nonSlaIds?.has(ticket.id) || isNonSlaRow(ticket));
        const resEval = evaluateTicketSla(ticket, { asOf: options.asOf, isNonSla });
        if (resEval !== null) {
            row.evaluated += 1;
            if (resEval === 1) row.met += 1;
            else row.breached += 1;
        }
        const frEval = evaluateTicketFirstResponse(ticket, { asOf: options.asOf, isNonSla });
        if (frEval !== null) {
            row.firstResponseEvaluated += 1;
            if (frEval === 1) row.firstResponseMet += 1;
        }
    }

    const rows = Array.from(byPriority.values()).map((row) => ({
        ...row,
        complianceRate: metricRate(row.met, row.evaluated),
        firstResponseRate: metricRate(row.firstResponseMet, row.firstResponseEvaluated),
    }));

    const evaluated = rows.reduce((s, r) => s + r.evaluated, 0);
    const met = rows.reduce((s, r) => s + r.met, 0);
    const breached = rows.reduce((s, r) => s + r.breached, 0);
    const frEval = rows.reduce((s, r) => s + r.firstResponseEvaluated, 0);
    const frMet = rows.reduce((s, r) => s + r.firstResponseMet, 0);

    return {
        rows,
        totals: {
            priority: 'TOTAL',
            label: 'Total',
            evaluated,
            met,
            breached,
            complianceRate: metricRate(met, evaluated),
            firstResponseEvaluated: frEval,
            firstResponseMet: frMet,
            firstResponseRate: metricRate(frMet, frEval),
        },
    };
}

export function extractMonthlyPdfExceptions(
    tickets: readonly TicketReportInput[],
    options: {
        asOf: Date;
        schedule: BusinessSchedule;
        nonSlaIds?: ReadonlySet<string>;
        cancelActors?: ReadonlyMap<string, CancelActorMeta>;
        businessHoursByPriority?: ReadonlyMap<string, boolean>;
    },
): { breached: BreachedTicketHighlight[]; cancelled: CancelledTicketHighlight[] } {
    const breached: BreachedTicketHighlight[] = [];
    const cancelled: CancelledTicketHighlight[] = [];

    for (const ticket of tickets) {
        const number = ticket.ticketNumber || ticket.id.slice(0, 8);
        const isNonSla = Boolean(options.nonSlaIds?.has(ticket.id) || isNonSlaRow(ticket));
        if (ticket.status === 'CANCELLED') {
            const actor = options.cancelActors?.get(ticket.id);
            const reasonText = ticket.cancelReasonCode
                ? formatCancelReason(ticket.cancelReasonCode, ticket.cancelReason)
                : (ticket.cancelReason?.trim() || 'Dibatalkan');
            cancelled.push({
                ticketNumber: number,
                priorityLabel: priorityReportLabel(ticket.priority),
                actorName: actor?.name?.trim() || ticket.assignedTo?.fullName || ticket.user?.fullName || 'Sistem',
                reasonText,
            });
            continue;
        }
        const statusInfo = describeTicketSlaStatus(ticket, {
            asOf: options.asOf,
            schedule: options.schedule,
            isNonSla,
            businessHoursOnly: options.businessHoursByPriority?.get(ticket.priority) ?? true,
        });
        if (statusInfo.tone === 'breached') {
            breached.push({
                ticketNumber: number,
                priority: ticket.priority,
                priorityLabel: priorityReportLabel(ticket.priority),
                picName: ticket.assignedTo?.fullName || 'Belum ditugaskan',
                overdueLabel: statusInfo.label.replace(/^Melewati SLA\s*/, '').replace(/[()]/g, '') || 'Melewati target',
                note: formatTicketKeterangan(ticket),
            });
        }
    }

    return { breached, cancelled };
}
