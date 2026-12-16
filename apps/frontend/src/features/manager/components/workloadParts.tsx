import React from 'react';
import { cn } from '@/lib/utils';
import { DASH_COLORS, cssVars } from '@/features/dashboard/components/DashboardParts';

/** Points at which the capacity meter is full (production thresholds: 0 / ≤3 / ≤6 / >6). */
export const FULL_POINTS = 8;
const OPTIMAL_MAX = 3;
const BUSY_MAX = 6;

export type WorkloadLevelKey = 'STANDBY' | 'OPTIMAL' | 'BUSY' | 'OVERLOAD';
export interface WorkloadLevel { key: WorkloadLevelKey; label: string; color: string; ink: string; hint: string }

const LEVELS: Readonly<Record<WorkloadLevelKey, WorkloadLevel>> = {
    STANDBY: { key: 'STANDBY', label: 'Standby', color: DASH_COLORS.green, ink: DASH_COLORS.inkGreen, hint: 'Siap & prioritas utama menerima tiket baru berikutnya' },
    OPTIMAL: { key: 'OPTIMAL', label: 'Optimal', color: DASH_COLORS.blue, ink: DASH_COLORS.blue, hint: 'Beban kerja seimbang dan dalam ritme penanganan ideal' },
    BUSY: { key: 'BUSY', label: 'Padat', color: DASH_COLORS.orange, ink: DASH_COLORS.inkOrange, hint: 'Beban cukup tinggi, fokus selesaikan tiket prioritas' },
    OVERLOAD: { key: 'OVERLOAD', label: 'Overload', color: DASH_COLORS.red, ink: DASH_COLORS.inkRed, hint: 'Kapasitas maksimal, tiket baru dialihkan ke rekan lain' },
};

/** One level scale for the personal header and the team table. */
export const workloadLevel = (points: number): WorkloadLevel => {
    if (points <= 0) return LEVELS.STANDBY;
    if (points <= OPTIMAL_MAX) return LEVELS.OPTIMAL;
    if (points <= BUSY_MAX) return LEVELS.BUSY;
    return LEVELS.OVERLOAD;
};

/** Scale under the personal meter: each band spans its share of the 8 points. */
export const WORKLOAD_SCALE: readonly { level: WorkloadLevel; span: number }[] = [
    { level: LEVELS.OPTIMAL, span: OPTIMAL_MAX },
    { level: LEVELS.BUSY, span: BUSY_MAX - OPTIMAL_MAX },
    { level: LEVELS.OVERLOAD, span: FULL_POINTS - BUSY_MAX },
];

const ROLE_SHORT: Readonly<Record<string, string>> = {
    ADMIN: 'Admin', AGENT: 'Agent', AGENT_ADMIN: 'Agent Admin', AGENT_ORACLE: 'Oracle Specialist', AGENT_OPERATIONAL_SUPPORT: 'Ops Support', MANAGER: 'Manager',
};
const ROLE_FULL: Readonly<Record<string, string>> = {
    ...ROLE_SHORT, AGENT_OPERATIONAL_SUPPORT: 'Agent Operational Support',
};
export const titleCase = (v: string) => v.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
const fallbackRole = (role: string) => titleCase(role.replace('AGENT_', '').replace(/_/g, ' '));
export const roleLabel = (role: string) => ROLE_SHORT[role] ?? fallbackRole(role);
export const roleFullLabel = (role: string) => ROLE_FULL[role] ?? fallbackRole(role);

export const STATUS_LABELS: Readonly<Record<string, string>> = {
    TODO: 'Open', IN_PROGRESS: 'In Progress', WAITING_VENDOR: 'Waiting Vendor', RESOLVED: 'Resolved', CLOSED: 'Closed', CANCELLED: 'Cancelled',
};
export const statusLabel = (status: string) => STATUS_LABELS[status] ?? titleCase(status.replace(/_/g, ' '));
export const priorityLabel = (priority: string) => titleCase((priority || '').replace(/_/g, ' '));
export const WAITING_VENDOR = 'WAITING_VENDOR';

/** Capacity in 8 cells, one per point: filled cells take the level colour, overflow fills all. */
export const WorkloadMeter: React.FC<{ points: number; className?: string }> = ({ points, className }) => {
    const lv = workloadLevel(points);
    const filled = Math.min(Math.max(points, 0), FULL_POINTS);
    return (
        <span className={cn('wl-cells', className)} style={cssVars({ '--c': lv.color })} role="img"
            aria-label={`Beban ${points} dari ${FULL_POINTS} poin, ${lv.label}`}>
            {Array.from({ length: FULL_POINTS }, (_, i) => <i key={i} className={i < filled ? 'is-on' : undefined} />)}
        </span>
    );
};
