/** Mirrors backend `report-overview.types.ts`: one report shared by the page, its PDF and its Excel workbook. */

export interface OverviewKpis {
    created: number;
    cancelled: number;
    eligible: number;
    resolved: number;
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
    avgPerDay: number;
}

export interface OverviewDay { date: string; created: number; resolved: number; pending: number }

export interface OverviewBreakdownRow { key: string; label: string; total: number; resolved: number; pending: number; slaBreached: number }

export interface OverviewPrioritySla {
    priority: string; label: string; total: number; evaluated: number; met: number; breached: number;
    rate: number | null; firstResponseRate: number | null; avgResolutionMinutes: number | null;
}

export interface OverviewTicketRef {
    id: string; ticketNumber: string; title: string; priority: string; status: string;
    category: string | null; requester: string | null; department: string | null; assignee: string | null;
    createdAt: string; resolvedAt: string | null;
    overdueMinutes: number | null; ageMinutes: number | null;
}

export interface OverviewAgentPriority {
    priority: string; label: string; assigned: number; resolved: number; slaEvaluated: number; slaMet: number; slaRate: number | null;
}

export interface OverviewAgentRow {
    agentId: string; name: string;
    assigned: number; resolved: number; pending: number; resolutionRate: number | null;
    avgResponseMinutes: number | null; firstResponseEvaluated: number; firstResponseMet: number; firstResponseRate: number | null;
    avgResolutionMinutes: number | null;
    slaEvaluated: number; slaMet: number; slaBreached: number; slaRate: number | null;
    ratingAvg: number | null; ratingCount: number;
    byPriority: OverviewAgentPriority[];
    breachedTickets: OverviewTicketRef[];
}

export type OverviewAgentTotals = Omit<OverviewAgentRow, 'agentId' | 'name' | 'byPriority' | 'breachedTickets'>;

export interface OverviewPeriod { startDate: string; endDate: string; label: string; shortLabel: string }

export interface ReportOverview {
    generatedAt: string;
    period: OverviewPeriod;
    previousPeriod: OverviewPeriod;
    scopeLabel: string;
    periodInProgress: boolean;
    kpis: OverviewKpis;
    previous: OverviewKpis;
    daily: OverviewDay[];
    byStatus: OverviewBreakdownRow[];
    byPriority: OverviewBreakdownRow[];
    slaByPriority: OverviewPrioritySla[];
    byCategory: OverviewBreakdownRow[];
    byDepartment: OverviewBreakdownRow[];
    byTeam: OverviewBreakdownRow[];
    bySite: OverviewBreakdownRow[];
    attention: { breached: OverviewTicketRef[]; breachedTotal: number; oldest: OverviewTicketRef[] };
    agents: OverviewAgentRow[];
    agentTotals: OverviewAgentTotals;
    highlights: string[];
}
