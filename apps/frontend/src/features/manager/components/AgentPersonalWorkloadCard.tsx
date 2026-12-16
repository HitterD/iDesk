import React from 'react';
import { formatDistanceToNow, format } from 'date-fns';
import { id as idLocale } from 'date-fns/locale';
import { Award, Clock, Ticket } from 'lucide-react';
import { DashAvatar, DashBub, DASH_COLORS, cssVars } from '@/features/dashboard/components/DashboardParts';
import type { AgentWorkloadDto } from '@/lib/api/workload.api';
import { FULL_POINTS, WAITING_VENDOR, WORKLOAD_SCALE, WorkloadMeter, roleFullLabel, workloadLevel } from './workloadParts';
import '../workload.css';

interface AgentPersonalWorkloadCardProps {
    workload: AgentWorkloadDto | null;
    siteName?: string;
    loading?: boolean;
}

const Kpi: React.FC<{ icon: React.ElementType; color: string; label: string; children: React.ReactNode; className?: string }> = ({ icon: Icon, color, label, children, className }) => (
    <div className={className ? `wl-kpi ${className}` : 'wl-kpi'}>
        <span className="wl-kpi-label"><Icon aria-hidden="true" style={{ color }} />{label}</span>
        {children}
    </div>
);

/**
 * The signed-in agent's own strip: who they are, then four numbers (workload on the 8-point scale,
 * appraisal, last assignment, active tickets). Their tickets follow in MyActiveTicketsTable.
 */
export const AgentPersonalWorkloadCard: React.FC<AgentPersonalWorkloadCardProps> = ({ workload, siteName, loading = false }) => {
    if (loading && !workload) {
        return (
            <section className="wl-me" aria-busy="true" aria-label="Memuat ringkasan Anda">
                <div className="wl-me-who"><i className="dash-sk is-box" /><div className="grid flex-1 gap-1.5"><i className="dash-sk w-3/5" /><i className="dash-sk w-2/5" /></div></div>
                {[0, 1, 2, 3].map((i) => <div key={i} className="wl-kpi"><i className="dash-sk w-2/5" /><i className="dash-sk is-num" /></div>)}
            </section>
        );
    }
    if (!workload) return null;

    const points = workload.totalPoints || 0;
    const lv = workloadLevel(points);
    const site = workload.siteName || siteName;
    const list = workload.activeTickets;
    // The list holds waiting-vendor tickets too; count from it when present, else fall back to the DTO counters.
    const waiting = list ? list.filter((t) => t.status === WAITING_VENDOR).length : workload.waitingVendorCount || 0;
    const totalTickets = list ? list.length : (workload.activeTicketsCount || 0) + waiting;
    const last = workload.lastAssignedAt ? new Date(workload.lastAssignedAt) : null;

    return (
        <section className="wl-me" aria-label="Ringkasan beban Anda">
            <div className="wl-me-who">
                <span className="wl-me-avatar"><DashAvatar name={workload.agentName || '?'} /><i aria-hidden="true" title="Online" /></span>
                <div className="min-w-0">
                    <b className="wl-me-name">{workload.agentName}</b>
                    <span className="wl-me-tags">
                        <DashBub color={DASH_COLORS.green} ink={DASH_COLORS.inkGreen}>{roleFullLabel(workload.role)}</DashBub>
                        {site && <DashBub color={DASH_COLORS.accent} ink="hsl(var(--idesk-sapphire))">{site}{workload.siteCode ? ` (${workload.siteCode})` : ''}</DashBub>}
                    </span>
                    <small>{workload.email}</small>
                </div>
            </div>

            <Kpi icon={Ticket} color={lv.color} label="Beban kerja" className="is-load">
                <span className="wl-kpi-row">
                    <span className="wl-kpi-value">{points}<small> / {FULL_POINTS} pts</small></span>
                    <DashBub color={lv.color} ink={lv.ink} title={lv.hint}><span className="res-dot" aria-hidden="true" />{lv.label}</DashBub>
                </span>
                <WorkloadMeter points={points} />
                <span className="wl-scale" aria-hidden="true">
                    {WORKLOAD_SCALE.map(({ level, span }) => (
                        <span key={level.key} style={cssVars({ '--span': String(span), '--c': level.color })} className={level.key === lv.key ? 'is-on' : undefined}>{level.label}</span>
                    ))}
                </span>
            </Kpi>
            <Kpi icon={Award} color={DASH_COLORS.orange} label="Poin appraisal">
                <span className="wl-kpi-value">{workload.appraisalPoints || 0}</span>
            </Kpi>
            <Kpi icon={Clock} color={DASH_COLORS.blue} label="Penugasan terakhir">
                {last ? (
                    <>
                        <span className="wl-kpi-text">{formatDistanceToNow(last, { addSuffix: true, locale: idLocale })}</span>
                        <small className="wl-kpi-sub">{format(last, 'd MMM, HH.mm', { locale: idLocale })}</small>
                    </>
                ) : <span className="wl-kpi-text res-muted">Belum ada</span>}
            </Kpi>
            <Kpi icon={Ticket} color={DASH_COLORS.navy} label="Tiket aktif">
                <span className="wl-kpi-value">{totalTickets}</span>
                <small className="wl-kpi-sub">{waiting > 0 ? `${waiting} tunggu vendor, tidak dihitung poin` : 'semua dihitung poin'}</small>
            </Kpi>
        </section>
    );
};

export default AgentPersonalWorkloadCard;
