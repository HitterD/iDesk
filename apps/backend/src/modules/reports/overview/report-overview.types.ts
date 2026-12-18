/**
 * One report for the Reports page, its PDF and its Excel workbook. Every number is computed
 * once here, so the screen, the PDF and the workbook always agree.
 *
 * Cohort: tickets created in the period, with their status as the report is taken.
 * Durations are in working minutes for priorities whose SLA runs on working hours,
 * and in calendar minutes for priorities that run around the clock.
 */
export interface OverviewKpis {
    /** Tickets created in the period, cancelled ones included. */
    created: number;
    cancelled: number;
    /** created - cancelled: the base for the completion rate. */
    eligible: number;
    resolved: number;
    /** Still active: TODO, IN_PROGRESS or WAITING_VENDOR. */
    pending: number;
    waitingVendor: number;
    resolutionRate: number | null;
    slaEvaluated: number;
    slaMet: number;
    slaBreached: number;
    slaRate: number | null;
    firstResponseEvaluated: number;
    firstResponseMet: number;
    firstResponseRate: number | null;
    avgResponseMinutes: number | null;
    avgResolutionMinutes: number | null;
    /** created / days in the period up to today, one decimal. */
    avgPerDay: number;
}

export interface OverviewDay {
    /** YYYY-MM-DD in WIB. */
    date: string;
    created: number;
    /** Of the tickets created that day, how many are done now. */
    resolved: number;
    /** Of the tickets created that day, how many are still active now. */
    pending: number;
}

export interface OverviewBreakdownRow {
    key: string;
    label: string;
    total: number;
    resolved: number;
    pending: number;
    slaBreached: number;
}

export interface OverviewPrioritySla {
    priority: string;
    label: string;
    total: number;
    evaluated: number;
    met: number;
    breached: number;
    rate: number | null;
    firstResponseRate: number | null;
    avgResolutionMinutes: number | null;
}

export interface OverviewTicketRef {
    id: string;
    ticketNumber: string;
    title: string;
    priority: string;
    status: string;
    category: string | null;
    requester: string | null;
    department: string | null;
    assignee: string | null;
    createdAt: string;
    resolvedAt: string | null;
    /** Minutes past the SLA target (working minutes where the SLA uses them). Null when not breached. */
    overdueMinutes: number | null;
    /** Age so far in working minutes, for active tickets. */
    ageMinutes: number | null;
}

/** One row of the workbook's ticket detail sheet. Only exports ask for these. */
export interface OverviewTicketDetail extends OverviewTicketRef {
    team: string | null;
    site: string | null;
    source: string | null;
    /** met, breached, running (inside its target so far) or excluded (cancelled or without SLA). */
    slaState: 'met' | 'breached' | 'running' | 'excluded';
    responseMinutes: number | null;
    resolutionMinutes: number | null;
}

export interface OverviewAgentPriority {
    priority: string;
    label: string;
    assigned: number;
    resolved: number;
    slaEvaluated: number;
    slaMet: number;
    slaRate: number | null;
}

export interface OverviewAgentRow {
    agentId: string;
    name: string;
    assigned: number;
    resolved: number;
    pending: number;
    resolutionRate: number | null;
    avgResponseMinutes: number | null;
    firstResponseEvaluated: number;
    firstResponseMet: number;
    firstResponseRate: number | null;
    avgResolutionMinutes: number | null;
    slaEvaluated: number;
    slaMet: number;
    slaBreached: number;
    slaRate: number | null;
    ratingAvg: number | null;
    ratingCount: number;
    byPriority: OverviewAgentPriority[];
    breachedTickets: OverviewTicketRef[];
}

export type OverviewAgentTotals = Omit<OverviewAgentRow, 'agentId' | 'name' | 'byPriority' | 'breachedTickets'>;

export interface OverviewPeriod {
    startDate: string;
    endDate: string;
    label: string;
    /** Short label for comparisons, e.g. "Nov" or "11–17 Des". */
    shortLabel: string;
}

export interface ReportOverview {
    generatedAt: string;
    period: OverviewPeriod;
    previousPeriod: OverviewPeriod;
    scopeLabel: string;
    /** True when the period ends after today, so the daily series stops early. */
    periodInProgress: boolean;
    kpis: OverviewKpis;
    previous: OverviewKpis;
    daily: OverviewDay[];
    byStatus: OverviewBreakdownRow[];
    byPriority: OverviewBreakdownRow[];
    slaByPriority: OverviewPrioritySla[];
    byCategory: OverviewBreakdownRow[];
    byDepartment: OverviewBreakdownRow[];
    /** Per team when every team is in scope; empty otherwise. */
    byTeam: OverviewBreakdownRow[];
    /** Per site when every site is in scope; empty otherwise. */
    bySite: OverviewBreakdownRow[];
    attention: {
        breached: OverviewTicketRef[];
        breachedTotal: number;
        oldest: OverviewTicketRef[];
    };
    agents: OverviewAgentRow[];
    agentTotals: OverviewAgentTotals;
    /** Every ticket in the period, for exports only (absent on the page). */
    tickets?: OverviewTicketDetail[];
    /** Up to three plain-language sentences for page 1 of the PDF and the top of the page. */
    highlights: string[];
}
