import React from 'react';
import { AlertTriangle, Hourglass, Inbox, Lightbulb } from 'lucide-react';
import { ResEmpty, ResSkeletonRows } from '@/components/resources/ResourceParts';
import { DashDonut, DashPanel } from '@/features/dashboard/components/DashboardParts';
import { DASH_COLORS } from '@/features/dashboard/components/DashboardParts';
import { countDelta, durationDelta, fmtCount, fmtRate, fmtWorkMinutes, rateDelta } from '../overview/format';
import type { OverviewBreakdownRow, ReportOverview } from '../overview/types';
import { BreakdownLegend, BreakdownList, Kpi, OverviewTrend, PriorityDot, TREND_CAPTION, TicketList } from './OverviewParts';

const STATUS_COLOR: Readonly<Record<string, string>> = {
    TODO: DASH_COLORS.sky, IN_PROGRESS: DASH_COLORS.navy, WAITING_VENDOR: DASH_COLORS.orange,
    RESOLVED: DASH_COLORS.green, CLOSED: 'var(--dash-teal)', CANCELLED: DASH_COLORS.gray,
};
const statusItems = (rows: readonly OverviewBreakdownRow[]) =>
    rows.filter((r) => r.total > 0).map((r) => ({ label: r.label, value: r.total, color: STATUS_COLOR[r.key] ?? DASH_COLORS.gray }));

/** The five KPI cards, each compared with the previous period. Shared by both tabs' heads. */
export const OverviewKpis: React.FC<{ o?: ReportOverview; loading: boolean }> = ({ o, loading }) => {
    const k = o?.kpis;
    const p = o?.previous;
    const vs = o?.previousPeriod.shortLabel ?? '';
    return (
        <section className="rep-kpis" aria-label="Angka utama">
            <Kpi label="Tiket masuk" loading={loading} value={fmtCount(k?.created ?? 0)}
                note={k ? `${k.avgPerDay.toLocaleString('id-ID')} per hari${k.cancelled ? ` · ${k.cancelled} dibatalkan` : ''}` : undefined}
                delta={k && p ? countDelta(k.created, p.created, vs, 'none') : undefined} />
            <Kpi label="Selesai" tone="green" loading={loading} value={fmtCount(k?.resolved ?? 0)}
                note={k ? `${fmtRate(k.resolutionRate)} penyelesaian` : undefined}
                delta={k && p ? rateDelta(k.resolutionRate, p.resolutionRate, vs) : undefined} />
            <Kpi label="Masih berjalan" tone="amber" loading={loading} value={fmtCount(k?.pending ?? 0)}
                note={k ? (k.waitingVendor ? `${k.waitingVendor} menunggu vendor` : 'tidak ada yang menunggu vendor') : undefined}
                delta={k && p ? countDelta(k.pending, p.pending, vs, 'down') : undefined} />
            <Kpi label="Kepatuhan SLA" tone={k && k.slaBreached > 0 ? 'red' : 'blue'} loading={loading} value={fmtRate(k?.slaRate)}
                note={k ? `${k.slaBreached} dari ${k.slaEvaluated} lewat SLA` : undefined}
                delta={k && p ? rateDelta(k.slaRate, p.slaRate, vs) : undefined} />
            <Kpi label="Rata-rata penyelesaian" loading={loading} value={fmtWorkMinutes(k?.avgResolutionMinutes)}
                note={k ? `respon awal ${fmtWorkMinutes(k.avgResponseMinutes)} · jam kerja` : undefined}
                delta={k && p ? durationDelta(k.avgResolutionMinutes, p.avgResolutionMinutes, vs) : undefined} />
        </section>
    );
};

const SlaTable: React.FC<{ o: ReportOverview }> = ({ o }) => {
    const rows = o.slaByPriority;
    const k = o.kpis;
    return (
        <div className="rep-table-wrap">
            <table className="rep-table">
                <caption className="sr-only">Kepatuhan SLA per prioritas</caption>
                <thead><tr>
                    <th scope="col">Prioritas</th><th scope="col" className="is-num">Tiket</th><th scope="col" className="is-num">Dinilai</th>
                    <th scope="col" className="is-num">Lewat SLA</th><th scope="col" className="is-num">% SLA</th>
                    <th scope="col" className="is-num">Respon awal tepat</th><th scope="col" className="is-num">Rata-rata selesai</th>
                </tr></thead>
                <tbody>
                    {rows.map((r) => (
                        <tr key={r.priority}>
                            <th scope="row"><PriorityDot priority={r.priority} /></th>
                            <td className="is-num">{r.total}</td><td className="is-num">{r.evaluated}</td>
                            <td className={r.breached ? 'is-num is-bad' : 'is-num'}>{r.breached}</td>
                            <td className="is-num"><b>{fmtRate(r.rate)}</b></td>
                            <td className="is-num">{fmtRate(r.firstResponseRate)}</td>
                            <td className="is-num">{fmtWorkMinutes(r.avgResolutionMinutes)}</td>
                        </tr>
                    ))}
                </tbody>
                <tfoot><tr>
                    <th scope="row">Total</th><td className="is-num">{k.eligible}</td><td className="is-num">{k.slaEvaluated}</td>
                    <td className={k.slaBreached ? 'is-num is-bad' : 'is-num'}>{k.slaBreached}</td>
                    <td className="is-num"><b>{fmtRate(k.slaRate)}</b></td><td className="is-num">{fmtRate(k.firstResponseRate)}</td>
                    <td className="is-num">{fmtWorkMinutes(k.avgResolutionMinutes)}</td>
                </tr></tfoot>
            </table>
            <p className="rep-foot">Tiket dinilai setelah selesai atau setelah melewati targetnya. Durasi dalam jam kerja (Senin–Jumat, 08.00–17.00).</p>
        </div>
    );
};

interface SummaryTabProps { o?: ReportOverview; loading: boolean }

export const SummaryTab: React.FC<SummaryTabProps> = ({ o, loading }) => {
    if (!loading && o && o.kpis.created === 0) {
        return <div className="res-table"><ResEmpty icon={Inbox} title="Belum ada tiket">Tidak ada tiket yang masuk pada periode dan cakupan ini.</ResEmpty></div>;
    }
    const third = o?.byTeam.length ? { title: 'Per tim', rows: o.byTeam } : o?.bySite.length ? { title: 'Per site', rows: o.bySite } : null;
    return (
        <>
            <OverviewKpis o={o} loading={loading} />
            {o && o.highlights.length > 0 && (
                <section className="rep-highlights" aria-label="Poin utama">
                    <Lightbulb aria-hidden="true" />
                    <ul>{o.highlights.map((h) => <li key={h}>{h}</li>)}</ul>
                </section>
            )}
            <div className="res-grid-main">
                <DashPanel title="Tren harian">
                    <p className="dash-panel-sub">{TREND_CAPTION}{o?.periodInProgress ? '. Grafik berhenti di hari ini.' : '.'}</p>
                    {loading || !o ? <ResSkeletonRows rows={4} /> : <OverviewTrend daily={o.daily} />}
                </DashPanel>
                <DashPanel title="Status saat ini">
                    {loading || !o ? <ResSkeletonRows rows={3} /> : <DashDonut label="Per status" items={statusItems(o.byStatus)} />}
                </DashPanel>
            </div>

            <DashPanel title="Kepatuhan SLA per prioritas" className="mb-3">
                {loading || !o ? <ResSkeletonRows rows={4} /> : <SlaTable o={o} />}
            </DashPanel>

            <div className={third ? 'rep-grid3' : 'res-grid2'}>
                <DashPanel title="Per kategori">{loading || !o ? <ResSkeletonRows rows={4} /> : <><BreakdownList label="Per kategori" rows={o.byCategory} /><BreakdownLegend /></>}</DashPanel>
                <DashPanel title="Per departemen pemohon">{loading || !o ? <ResSkeletonRows rows={4} /> : <><BreakdownList label="Per departemen pemohon" rows={o.byDepartment} /><BreakdownLegend /></>}</DashPanel>
                {third && o && <DashPanel title={third.title}><BreakdownList label={third.title} rows={third.rows} /><BreakdownLegend /></DashPanel>}
            </div>

            <section className="rep-attention" aria-label="Perlu perhatian">
                <h2>Perlu perhatian</h2>
                <div className="res-grid2">
                    <DashPanel title={<><AlertTriangle aria-hidden="true" className="rep-ic is-bad" />Melewati SLA{o ? ` (${o.attention.breachedTotal})` : ''}</>} label="Melewati SLA">
                        {loading || !o ? <ResSkeletonRows rows={3} /> : (
                            <>
                                <TicketList tickets={o.attention.breached} kind="overdue" empty="Tidak ada tiket yang melewati SLA." />
                                {o.attention.breachedTotal > o.attention.breached.length && (
                                    <p className="rep-foot">Menampilkan {o.attention.breached.length} yang paling lama lewat. Semuanya ada di Excel, sheet Melewati SLA.</p>
                                )}
                            </>
                        )}
                    </DashPanel>
                    <DashPanel title={<><Hourglass aria-hidden="true" className="rep-ic" />Paling lama masih berjalan</>} label="Paling lama masih berjalan">
                        {loading || !o ? <ResSkeletonRows rows={3} /> : <TicketList tickets={o.attention.oldest} kind="age" empty="Semua tiket periode ini sudah selesai." />}
                    </DashPanel>
                </div>
            </section>
        </>
    );
};
