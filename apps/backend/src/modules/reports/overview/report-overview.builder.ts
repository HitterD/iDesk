import { businessMinutesBetween, localDateKey, type BusinessSchedule } from '../../sla-config/business-hours.calc';
import { evaluateTicketFirstResponse, evaluateTicketSla, metricRate, type SlaEvaluatableTicket } from '../utils/report-metrics.util';
import { PRIORITY_REPORT_ORDER, priorityReportLabel } from '../utils/sla-report.util';
import { REPORT_TEAM_LABELS, DEV_HANDLING_TEAMS, type ReportTeam } from '../utils/report-team-scope.util';
import { humanize } from '../generators/report-pdf-canvas';
import { overviewStatusLabel } from './report-overview.format';
import type {
    OverviewAgentPriority, OverviewAgentRow, OverviewAgentTotals, OverviewBreakdownRow, OverviewDay,
    OverviewKpis, OverviewMonthRow, OverviewPeriod, OverviewPrioritySla, OverviewTicketRef, ReportOverview,
} from './report-overview.types';
import { MONTHS, MONTHS_SHORT, isLongerThanOneMonth, lastDayOf } from './report-overview.period';

const TZ = 'Asia/Jakarta';
const DAY_MS = 86_400_000;
const DONE = new Set(['RESOLVED', 'CLOSED']);
const PENDING = new Set(['TODO', 'IN_PROGRESS', 'WAITING_VENDOR']);
const STATUS_ORDER = ['TODO', 'IN_PROGRESS', 'WAITING_VENDOR', 'RESOLVED', 'CLOSED', 'CANCELLED'];
/** Breakdowns show this many rows, then fold the rest into "Lainnya". */
export const BREAKDOWN_LIMIT = 8;
/** The page lists this many tickets per attention list; exports pass a larger limit. */
export const ATTENTION_LIMIT = 10;
const AGENT_BREACHED_LIMIT = 10;

/** The ticket fields the overview reads. Ticket entities satisfy it. */
export interface OverviewTicket extends SlaEvaluatableTicket {
    id: string;
    ticketNumber?: string | null;
    title?: string | null;
    priority: string;
    category?: string | null;
    handlingTeam?: string | null;
    siteId?: string | null;
    site?: { name?: string | null; code?: string | null } | null;
    user?: { fullName?: string | null; department?: { name?: string | null } | null } | null;
    assignedToId?: string | null;
    assignedTo?: { id?: string; fullName?: string | null; siteId?: string | null } | null;
    source?: string | null;
}

export interface OverviewRating { ticketId: string; agentId: string; rating: number }

export interface BuildOverviewInput {
    tickets: readonly OverviewTicket[];
    previousTickets: readonly OverviewTicket[];
    ratings: readonly OverviewRating[];
    period: OverviewPeriod & { start: Date; end: Date };
    previousPeriod: OverviewPeriod & { start: Date; end: Date };
    scope: { siteId?: string; team?: ReportTeam };
    scopeLabel: string;
    asOf: Date;
    schedule: BusinessSchedule;
    /** Priority -> whether its SLA counts working hours only. Missing means working hours. */
    businessHoursByPriority: ReadonlyMap<string, boolean>;
    nonSlaIds: ReadonlySet<string>;
}

const toDate = (value: unknown): Date | null => {
    if (!value) return null;
    const d = value instanceof Date ? value : new Date(value as string);
    return Number.isFinite(d.getTime()) ? d : null;
};
const round1 = (n: number) => Math.round(n * 10) / 10;
const avg = (values: number[]): number | null => values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;

/** Turns a minute gap into working or calendar minutes, depending on the priority's SLA clock. */
function durationFor(input: BuildOverviewInput) {
    return (priority: string, from: Date, to: Date): number => {
        if (to.getTime() <= from.getTime()) return 0;
        return input.businessHoursByPriority.get(priority) === false
            ? (to.getTime() - from.getTime()) / 60_000
            : businessMinutesBetween(from, to, input.schedule);
    };
}

interface TicketFacts {
    t: OverviewTicket;
    done: boolean;
    pending: boolean;
    cancelled: boolean;
    sla: 0 | 1 | null;
    fr: 0 | 1 | null;
    responseMinutes: number | null;
    resolutionMinutes: number | null;
    overdueMinutes: number | null;
    ageMinutes: number | null;
}

function factsFor(input: BuildOverviewInput, tickets: readonly OverviewTicket[]): TicketFacts[] {
    const dur = durationFor(input);
    const asOf = input.asOf;
    return tickets.map((t) => {
        const created = toDate(t.createdAt);
        const isNonSla = input.nonSlaIds.has(t.id);
        const done = DONE.has(t.status);
        const pending = PENDING.has(t.status);
        const cancelled = t.status === 'CANCELLED';
        const sla = evaluateTicketSla(t, { asOf, isNonSla }) as 0 | 1 | null;
        const fr = evaluateTicketFirstResponse(t, { asOf, isNonSla }) as 0 | 1 | null;
        const firstResponse = toDate(t.firstResponseAt);
        const resolved = toDate(t.resolvedAt);
        const responseMinutes = !cancelled && created && firstResponse && firstResponse >= created && firstResponse <= asOf
            ? dur(t.priority, created, firstResponse) : null;
        const resolutionMinutes = done && created && resolved && resolved >= created && resolved <= asOf
            ? dur(t.priority, created, resolved) : null;
        let overdueMinutes: number | null = null;
        if (sla === 0) {
            const target = toDate(t.slaTarget);
            const end = done && resolved ? resolved
                : t.status === 'WAITING_VENDOR' ? (toDate(t.lastPausedAt ?? t.waitingVendorAt) ?? asOf) : asOf;
            overdueMinutes = target ? Math.round(dur(t.priority, target, end)) : null;
        }
        const ageMinutes = pending && created ? Math.round(dur(t.priority, created, asOf)) : null;
        return { t, done, pending, cancelled, sla, fr, responseMinutes, resolutionMinutes, overdueMinutes, ageMinutes };
    });
}

function kpisOf(facts: TicketFacts[], days: number): OverviewKpis {
    const created = facts.length;
    const cancelled = facts.filter((f) => f.cancelled).length;
    const resolved = facts.filter((f) => f.done).length;
    const pending = facts.filter((f) => f.pending).length;
    const slaFacts = facts.filter((f) => f.sla !== null);
    const slaMet = slaFacts.filter((f) => f.sla === 1).length;
    const frFacts = facts.filter((f) => f.fr !== null);
    const frMet = frFacts.filter((f) => f.fr === 1).length;
    const responses = facts.map((f) => f.responseMinutes).filter((m): m is number => m !== null);
    const resolutions = facts.map((f) => f.resolutionMinutes).filter((m): m is number => m !== null);
    return {
        created,
        cancelled,
        eligible: created - cancelled,
        resolved,
        pending,
        waitingVendor: facts.filter((f) => f.t.status === 'WAITING_VENDOR').length,
        resolutionRate: metricRate(resolved, created - cancelled),
        slaEvaluated: slaFacts.length,
        slaMet,
        slaBreached: slaFacts.length - slaMet,
        slaRate: metricRate(slaMet, slaFacts.length),
        firstResponseEvaluated: frFacts.length,
        firstResponseMet: frMet,
        firstResponseRate: metricRate(frMet, frFacts.length),
        avgResponseMinutes: avg(responses),
        avgResolutionMinutes: avg(resolutions),
        avgPerDay: days > 0 ? round1(created / days) : 0,
    };
}

/** Days from start to the earlier of end and today, counted in WIB. At least 1. */
function dayKeys(start: Date, end: Date, asOf: Date): string[] {
    const last = localDateKey(end.getTime() < asOf.getTime() ? end : asOf, TZ);
    const keys: string[] = [];
    let cursor = localDateKey(start, TZ);
    for (let i = 0; i < 400 && cursor <= last; i++) {
        keys.push(cursor);
        cursor = new Date(new Date(`${cursor}T12:00:00Z`).getTime() + DAY_MS).toISOString().slice(0, 10);
    }
    return keys.length ? keys : [localDateKey(start, TZ)];
}

function breakdown(facts: TicketFacts[], keyOf: (t: OverviewTicket) => string, labelOf: (key: string) => string, options?: { limit?: number; order?: string[] }): OverviewBreakdownRow[] {
    const rows = new Map<string, OverviewBreakdownRow>();
    for (const f of facts) {
        const key = keyOf(f.t) || '—';
        const row = rows.get(key) ?? { key, label: labelOf(key), total: 0, resolved: 0, pending: 0, slaBreached: 0 };
        row.total++;
        if (f.done) row.resolved++;
        if (f.pending) row.pending++;
        if (f.sla === 0) row.slaBreached++;
        rows.set(key, row);
    }
    const list = [...rows.values()];
    if (options?.order) {
        const rank = (k: string) => { const i = options.order!.indexOf(k); return i < 0 ? 99 : i; };
        return list.sort((a, b) => rank(a.key) - rank(b.key));
    }
    list.sort((a, b) => b.total - a.total || a.label.localeCompare(b.label));
    const limit = options?.limit ?? BREAKDOWN_LIMIT;
    if (list.length <= limit) return list;
    const head = list.slice(0, limit);
    const rest = list.slice(limit).reduce<OverviewBreakdownRow>((acc, r) => ({
        ...acc,
        total: acc.total + r.total,
        resolved: acc.resolved + r.resolved,
        pending: acc.pending + r.pending,
        slaBreached: acc.slaBreached + r.slaBreached,
    }), { key: '__other__', label: `Lainnya (${list.length - limit})`, total: 0, resolved: 0, pending: 0, slaBreached: 0 });
    return [...head, rest];
}

function ticketRef(f: TicketFacts): OverviewTicketRef {
    const t = f.t;
    return {
        id: t.id,
        ticketNumber: t.ticketNumber ?? t.id.slice(0, 8),
        title: t.title ?? '',
        priority: t.priority,
        status: t.status,
        category: t.category ?? null,
        requester: t.user?.fullName ?? null,
        department: t.user?.department?.name ?? null,
        assignee: t.assignedTo?.fullName ?? null,
        createdAt: (toDate(t.createdAt) ?? new Date(0)).toISOString(),
        resolvedAt: toDate(t.resolvedAt)?.toISOString() ?? null,
        overdueMinutes: f.overdueMinutes,
        ageMinutes: f.ageMinutes,
    };
}

/**
 * Whether a ticket counts for the technician table: assigned and not cancelled. In a site report,
 * IT Support tickets count only for that site's own agents; dev teams work across sites and always
 * count (the same rule as the agent-performance report).
 */
export function countsForAgents(ticket: OverviewTicket, scope: BuildOverviewInput['scope']): boolean {
    if (ticket.status === 'CANCELLED' || !ticket.assignedToId) return false;
    if (!scope.siteId || (scope.team && scope.team !== 'OPS_SUPPORT')) return true;
    return (DEV_HANDLING_TEAMS as readonly string[]).includes(ticket.handlingTeam ?? '') || ticket.assignedTo?.siteId === scope.siteId;
}

/** "Desember 2026 (s.d. 28 Des)" for a month the data covers only in part. */
function monthLabel(month: string, fromKey: string, toKey: string): string {
    const [y, m] = month.split('-').map(Number);
    const short = MONTHS_SHORT[m - 1];
    const from = Number(fromKey.slice(8));
    const to = Number(toKey.slice(8));
    const cutStart = from > 1;
    const cutEnd = to < lastDayOf(y, m);
    const note = cutStart && cutEnd ? ` (${from}–${to} ${short})` : cutStart ? ` (mulai ${from} ${short})` : cutEnd ? ` (s.d. ${to} ${short})` : '';
    return `${MONTHS[m - 1]} ${y}${note}`;
}

/** One row per month of a period longer than one month; months that have not started are left out. */
function monthRows(facts: TicketFacts[], input: BuildOverviewInput): OverviewMonthRow[] {
    const { startDate, endDate } = input.period;
    if (!isLongerThanOneMonth(startDate, endDate)) return [];
    const today = localDateKey(input.asOf, TZ);
    const dataEnd = today < endDate ? today : endDate;
    const byMonth = new Map<string, TicketFacts[]>();
    for (const f of facts) {
        const created = toDate(f.t.createdAt);
        if (!created) continue;
        const key = localDateKey(created, TZ).slice(0, 7);
        byMonth.set(key, [...(byMonth.get(key) ?? []), f]);
    }
    const rows: OverviewMonthRow[] = [];
    let [y, m] = startDate.split('-').map(Number);
    for (let month = startDate.slice(0, 7); month <= dataEnd.slice(0, 7); month = `${y}-${String(m).padStart(2, '0')}`) {
        const first = `${month}-01`;
        const last = `${month}-${lastDayOf(y, m)}`;
        const k = kpisOf(byMonth.get(month) ?? [], 1);
        rows.push({
            month,
            label: monthLabel(month, first < startDate ? startDate : first, last > dataEnd ? dataEnd : last),
            total: k.created, cancelled: k.cancelled, resolved: k.resolved, pending: k.pending, resolutionRate: k.resolutionRate,
        });
        [y, m] = m === 12 ? [y + 1, 1] : [y, m + 1];
    }
    return rows;
}

function agentRows(facts: TicketFacts[], ratings: readonly OverviewRating[], scope: BuildOverviewInput['scope']): { rows: OverviewAgentRow[]; totals: OverviewAgentTotals } {
    const assigned = facts.filter((f) => countsForAgents(f.t, scope));
    const ratingByTicket = new Map<string, OverviewRating[]>();
    for (const r of ratings) ratingByTicket.set(r.ticketId, [...(ratingByTicket.get(r.ticketId) ?? []), r]);

    const groups = new Map<string, TicketFacts[]>();
    for (const f of assigned) groups.set(f.t.assignedToId!, [...(groups.get(f.t.assignedToId!) ?? []), f]);

    const summarize = (list: TicketFacts[], agentId?: string): OverviewAgentTotals => {
        const k = kpisOf(list, 1);
        const scores = list.flatMap((f) => (ratingByTicket.get(f.t.id) ?? []).filter((r) => !agentId || r.agentId === agentId).map((r) => r.rating));
        return {
            assigned: list.length,
            resolved: k.resolved,
            pending: k.pending,
            resolutionRate: metricRate(k.resolved, list.length),
            avgResponseMinutes: k.avgResponseMinutes,
            firstResponseEvaluated: k.firstResponseEvaluated,
            firstResponseMet: k.firstResponseMet,
            firstResponseRate: k.firstResponseRate,
            avgResolutionMinutes: k.avgResolutionMinutes,
            slaEvaluated: k.slaEvaluated,
            slaMet: k.slaMet,
            slaBreached: k.slaBreached,
            slaRate: k.slaRate,
            ratingAvg: scores.length ? Math.round(avg(scores)! * 10) / 10 : null,
            ratingCount: scores.length,
        };
    };

    const rows: OverviewAgentRow[] = [...groups.entries()].map(([agentId, list]) => {
        const byPriority: OverviewAgentPriority[] = PRIORITY_REPORT_ORDER
            .map((p) => {
                const pl = list.filter((f) => f.t.priority === p);
                const evaluated = pl.filter((f) => f.sla !== null);
                const met = evaluated.filter((f) => f.sla === 1).length;
                return {
                    priority: p, label: priorityReportLabel(p), assigned: pl.length,
                    resolved: pl.filter((f) => f.done).length,
                    slaEvaluated: evaluated.length, slaMet: met, slaRate: metricRate(met, evaluated.length),
                };
            })
            .filter((r) => r.assigned > 0);
        const breachedTickets = list.filter((f) => f.sla === 0)
            .sort((a, b) => (b.overdueMinutes ?? 0) - (a.overdueMinutes ?? 0))
            .slice(0, AGENT_BREACHED_LIMIT)
            .map(ticketRef);
        return {
            agentId,
            name: list[0].t.assignedTo?.fullName ?? 'Tanpa nama',
            ...summarize(list, agentId),
            byPriority,
            breachedTickets,
        };
    });
    rows.sort((a, b) => b.resolved - a.resolved || (b.slaRate ?? -1) - (a.slaRate ?? -1) || a.name.localeCompare(b.name));
    return { rows, totals: summarize(assigned) };
}

const pctText = (n: number | null) => n == null ? '—' : `${n.toLocaleString('id-ID', { maximumFractionDigits: 1 })}%`;

function highlightsFor(k: OverviewKpis, prev: OverviewKpis, prevLabel: string, byCategory: OverviewBreakdownRow[], slaByPriority: OverviewPrioritySla[]): string[] {
    const lines: string[] = [];
    if (k.created === 0) return ['Belum ada tiket masuk pada periode ini.'];
    const diff = k.created - prev.created;
    const change = prev.created > 0
        ? `${diff >= 0 ? 'naik' : 'turun'} ${Math.abs(Math.round(diff / prev.created * 100))}% dari ${prevLabel} (${prev.created})`
        : `belum ada pembanding dari ${prevLabel}`;
    lines.push(`${k.created} tiket masuk, ${change}. ${k.resolved} sudah selesai (${pctText(k.resolutionRate)}) dan ${k.pending} masih berjalan.`);
    if (k.slaEvaluated > 0) {
        const worst = [...slaByPriority].filter((p) => p.breached > 0).sort((a, b) => b.breached - a.breached)[0];
        lines.push(k.slaBreached === 0
            ? `Semua ${k.slaEvaluated} tiket yang dinilai memenuhi SLA.`
            : `Kepatuhan SLA ${pctText(k.slaRate)}: ${k.slaBreached} dari ${k.slaEvaluated} tiket melewati SLA${worst ? `, terbanyak di prioritas ${worst.label} (${worst.breached})` : ''}.`);
    }
    const top = byCategory.find((c) => c.key !== '__other__');
    if (top) lines.push(`Kategori terbanyak: ${top.label} dengan ${top.total} tiket (${Math.round(top.total / k.created * 100)}% dari semua tiket).`);
    return lines.slice(0, 3);
}

export function buildReportOverview(input: BuildOverviewInput, options: { attentionLimit?: number } = {}): ReportOverview {
    const attentionLimit = options.attentionLimit ?? ATTENTION_LIMIT;
    const facts = factsFor(input, input.tickets);
    const prevFacts = factsFor(input, input.previousTickets);
    const days = dayKeys(input.period.start, input.period.end, input.asOf);
    const prevDays = dayKeys(input.previousPeriod.start, input.previousPeriod.end, input.asOf);
    const kpis = kpisOf(facts, days.length);
    const previous = kpisOf(prevFacts, prevDays.length);

    const dayMap = new Map<string, OverviewDay>(days.map((date) => [date, { date, created: 0, resolved: 0, pending: 0 }]));
    for (const f of facts) {
        const created = toDate(f.t.createdAt);
        const day = created ? dayMap.get(localDateKey(created, TZ)) : undefined;
        if (!day) continue;
        day.created++;
        if (f.done) day.resolved++;
        if (f.pending) day.pending++;
    }

    const slaByPriority: OverviewPrioritySla[] = PRIORITY_REPORT_ORDER.map((p) => {
        // Cancelled tickets are left out, so the column adds up to the total of active and done tickets.
        const list = facts.filter((f) => f.t.priority === p && !f.cancelled);
        const evaluated = list.filter((f) => f.sla !== null);
        const met = evaluated.filter((f) => f.sla === 1).length;
        const fr = list.filter((f) => f.fr !== null);
        return {
            priority: p,
            label: priorityReportLabel(p),
            total: list.length,
            evaluated: evaluated.length,
            met,
            breached: evaluated.length - met,
            rate: metricRate(met, evaluated.length),
            firstResponseRate: metricRate(fr.filter((f) => f.fr === 1).length, fr.length),
            avgResolutionMinutes: avg(list.map((f) => f.resolutionMinutes).filter((m): m is number => m !== null)),
        };
    });

    const byCategory = breakdown(facts, (t) => t.category ?? '', (k) => k === '—' ? 'Tanpa kategori' : humanize(k));
    const breachedAll = facts.filter((f) => f.sla === 0)
        .sort((a, b) => (b.overdueMinutes ?? 0) - (a.overdueMinutes ?? 0));
    const oldest = facts.filter((f) => f.pending)
        .sort((a, b) => (toDate(a.t.createdAt)?.getTime() ?? 0) - (toDate(b.t.createdAt)?.getTime() ?? 0))
        .slice(0, attentionLimit);
    const agents = agentRows(facts, input.ratings, input.scope);

    return {
        generatedAt: input.asOf.toISOString(),
        period: strip(input.period),
        previousPeriod: strip(input.previousPeriod),
        scopeLabel: input.scopeLabel,
        periodInProgress: input.period.end.getTime() > input.asOf.getTime(),
        kpis,
        previous,
        daily: [...dayMap.values()],
        monthly: monthRows(facts, input),
        agentMonthly: monthRows(facts.filter((f) => countsForAgents(f.t, input.scope)), input),
        byStatus: breakdown(facts, (t) => t.status, overviewStatusLabel, { order: STATUS_ORDER }),
        byPriority: breakdown(facts, (t) => t.priority, priorityReportLabel, { order: [...PRIORITY_REPORT_ORDER] }),
        slaByPriority,
        byCategory,
        byDepartment: breakdown(facts, (t) => t.user?.department?.name ?? '', (k) => k === '—' ? 'Tanpa departemen' : k),
        byTeam: input.scope.team ? [] : breakdown(facts, (t) => t.handlingTeam ?? '', (k) => REPORT_TEAM_LABELS[k as ReportTeam] ?? humanize(k)),
        bySite: input.scope.siteId ? [] : breakdown(facts, (t) => t.site?.code ?? t.site?.name ?? '', (k) => k === '—' ? 'Tanpa site' : k),
        attention: {
            breached: breachedAll.slice(0, attentionLimit).map(ticketRef),
            breachedTotal: breachedAll.length,
            oldest: oldest.map(ticketRef),
        },
        agents: agents.rows,
        agentTotals: agents.totals,
        highlights: highlightsFor(kpis, previous, input.previousPeriod.label, byCategory, slaByPriority),
    };
}

function strip(p: OverviewPeriod & { start: Date; end: Date }): OverviewPeriod {
    return { startDate: p.startDate, endDate: p.endDate, label: p.label, shortLabel: p.shortLabel };
}
