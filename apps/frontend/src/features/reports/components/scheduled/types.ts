import type { ReportTeam } from '../../reportTeams';

export type ReportType = 'MONTHLY_SUMMARY' | 'AGENT_PERFORMANCE' | 'TICKET_VOLUME';
export type ScheduleType = 'DAILY' | 'WEEKLY' | 'MONTHLY';
/** Legacy; superseded by targetTeam. */
export type TargetAgentCategory = 'REGULAR' | 'ORACLE' | null;

export interface ScheduledReportConfig {
    id: string;
    name: string;
    reportType: ReportType;
    schedule: ScheduleType;
    sendTime: string; // HH:mm format
    siteId: string;
    site?: {
        id: string;
        code: string;
        name: string;
    };
    recipientUserIds: string[];
    targetAgentCategory: TargetAgentCategory;
    /** Team the report covers; null = every team. */
    targetTeam?: ReportTeam | null;
    isActive: boolean;
    lastRunAt?: string | null;
    /** When it sends next; null while paused. */
    nextRunAt?: string | null;
    /** How the most recent run went, if it ever ran. */
    lastExecution?: {
        status: 'SUCCESS' | 'PARTIAL' | 'FAILED';
        executedAt: string;
        recipientsCount: number;
        emailsSent: number;
        errorMessage?: string | null;
    } | null;
    createdAt: string;
    updatedAt: string;
}

export interface ScheduledReportExecution {
    id: string;
    configId: string;
    executedAt: string;
    status: 'SUCCESS' | 'PARTIAL' | 'FAILED';
    recipientsCount: number;
    emailsSent: number;
    errorMessage?: string | null;
    metadata?: Record<string, unknown> | null;
}

export interface RecipientUser {
    id: string;
    fullName: string;
    email: string;
    role: string;
    siteId?: string;
    avatarUrl?: string | null;
}

export interface SiteOption {
    id: string;
    code: string;
    name: string;
}

/** Last-run status in the report's words; shared by the schedule list and its history. */
export const EXECUTION_STATUS_LABEL: Readonly<Record<string, string>> = { SUCCESS: 'Berhasil', PARTIAL: 'Sebagian terkirim', FAILED: 'Gagal' };
