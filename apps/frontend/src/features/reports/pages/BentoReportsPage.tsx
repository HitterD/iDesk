import React, { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { AlertTriangle, CalendarClock, ChartColumn, LayoutDashboard, Users } from 'lucide-react';
import { toast } from 'sonner';
import api from '@/lib/api';
import { logger } from '@/lib/logger';
import { useAuth } from '@/stores/useAuth';
import { SiteSelector } from '@/components/site/SiteSelector';
import type { SegmentedOption } from '@/components/ui/segmented-control';
import { ResHead } from '@/components/resources/ResourceParts';
import { MgBanner, MgPanel, MgTabs, useTabDirection } from '@/components/management/MgmtParts';
import { PDFPreviewModal, usePDFPreview } from '../components/PDFPreviewModal';
import { ScheduledReportsTab } from '../components/scheduled/ScheduledReportsTab';
import { ExportMenu, PeriodPop, TeamPop } from '../components/ReportFilterBar';
import { SummaryTab } from '../components/SummaryTab';
import { AgentsTab } from '../components/AgentsTab';
import { lockedTeamForRole, type ReportTeam } from '../reportTeams';
import { scopeQuery, thisMonth, wholeMonth, type ReportPeriod } from '../overview/period';
import type { ReportOverview } from '../overview/types';
import '../reports.css';

type ReportTab = 'ringkasan' | 'teknisi' | 'jadwal';
const TAB_ORDER: readonly ReportTab[] = ['ringkasan', 'teknisi', 'jadwal'];
/** Old links (?tab=monthly, agent, volume, scheduled) still open the right tab. */
const LEGACY_TABS: Readonly<Record<string, ReportTab>> = { monthly: 'ringkasan', volume: 'ringkasan', agent: 'teknisi', scheduled: 'jadwal' };
const tabFromParam = (v: string | null): ReportTab | null =>
    !v ? null : (TAB_ORDER as readonly string[]).includes(v) ? (v as ReportTab) : LEGACY_TABS[v] ?? null;
/** Managers read reports; scheduling recurring ones stays with the admin. */
const ROLES_WITHOUT_SCHEDULED = ['MANAGER'];
/** Matches backend TICKET_CROSS_SITE_ROLES; general module policy intentionally differs. */
const CROSS_SITE_ROLES = ['ADMIN', 'MANAGER', 'AGENT_ORACLE', 'AGENT_WEB_DEV', 'AGENT_MOBILE_DEV'];
const COHORT = 'Tiket yang dibuat dalam periode, dengan status saat laporan diambil';

const fileStem = (p: ReportPeriod) => `${p.startDate}_${p.endDate}`;
const timeOf = (iso: string) => new Date(iso).toLocaleString('id-ID', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Jakarta' });

export const BentoReportsPage: React.FC = () => {
    const [params] = useSearchParams();
    const { user: authUser } = useAuth();
    const showScheduled = !ROLES_WITHOUT_SCHEDULED.includes(authUser?.role ?? '');
    const tabOrder = useMemo(() => TAB_ORDER.filter((t) => showScheduled || t !== 'jadwal'), [showScheduled]);
    const requested = tabFromParam(params.get('tab'));
    const [activeTab, setActiveTab] = useState<ReportTab>(requested && tabOrder.includes(requested) ? requested : 'ringkasan');
    const tabDir = useTabDirection(tabOrder, activeTab);
    const [period, setPeriod] = useState<ReportPeriod>(() => thisMonth());
    const [exporting, setExporting] = useState(false);
    const pdfPreview = usePDFPreview();

    // Team scope applies to every tab and export. Agents are locked to their own team (enforced server-side too).
    const lockedTeam = lockedTeamForRole(authUser?.role);
    const [selectedTeam, setSelectedTeam] = useState<ReportTeam | null>(null);
    const team = lockedTeam ?? selectedTeam;
    const crossSite = CROSS_SITE_ROLES.includes(authUser?.role ?? '');
    const [siteSelection, setSiteSelection] = useState<{ actor: string; siteId: string | null } | null>(null);
    const actorKey = `${authUser?.id}:${authUser?.role}:${authUser?.siteId}`;
    const siteId = crossSite && siteSelection?.actor === actorKey ? siteSelection.siteId : authUser?.siteId || null;
    const scopeReady = !!authUser && (crossSite || !!siteId);
    const query = scopeQuery(period, siteId, team);

    const { data: overview, isLoading, error } = useQuery<ReportOverview>({
        queryKey: ['reports', 'overview', query, actorKey],
        queryFn: async () => (await api.get(`/reports/overview?${query}`)).data,
        enabled: scopeReady && activeTab !== 'jadwal',
        staleTime: 60_000,
        retry: 1,
    });
    if (error) logger.error('Report fetch error:', error);

    const downloadFile = async (url: string, filename: string, what: string) => {
        setExporting(true);
        const toastId = toast.loading(`Menyiapkan ${what}…`);
        try {
            const response = await api.get(url, { responseType: 'blob' });
            const blobUrl = window.URL.createObjectURL(new Blob([response.data]));
            const link = document.createElement('a');
            link.href = blobUrl;
            link.setAttribute('download', filename);
            document.body.appendChild(link);
            link.click();
            link.remove();
            window.URL.revokeObjectURL(blobUrl);
            toast.success(`${what} sudah diunduh`, { id: toastId, description: filename });
        } catch (err) {
            logger.error('Failed to download report:', err);
            toast.error(`${what} gagal diunduh`, { id: toastId, description: 'Coba lagi sebentar lagi.' });
        } finally {
            setExporting(false);
        }
    };

    const isAgents = activeTab === 'teknisi';
    const pdf = isAgents
        ? { path: 'agents', file: `kinerja-teknisi_${fileStem(period)}.pdf`, title: 'Laporan Kinerja Teknisi', name: 'kinerja teknisi' }
        : { path: 'summary', file: `ringkasan-layanan-ti_${fileStem(period)}.pdf`, title: 'Laporan Layanan TI', name: 'ringkasan' };
    const pdfUrl = `/reports/export/pdf/${pdf.path}?${query}`;
    // Excel stays the workbooks the page had before: the monthly one for a whole month on Ringkasan,
    // otherwise the comprehensive one for the date range.
    const month = isAgents ? null : wholeMonth(period);
    const scopeParams = scopeQuery(period, siteId, team).replace(/^startDate=[^&]*&endDate=[^&]*/, '');
    const excel = month
        ? { url: `/reports/export/excel?month=${month.month}&year=${month.year}${scopeParams}`, file: `monthly-report-${month.month}-${month.year}.xlsx`, name: 'bulanan' }
        : { url: `/reports/export/excel/custom?${query}`, file: `comprehensive-report-${period.startDate}-to-${period.endDate}.xlsx`, name: 'lengkap' };

    const tabs: SegmentedOption<ReportTab>[] = [
        { value: 'ringkasan', label: 'Ringkasan', icon: LayoutDashboard },
        { value: 'teknisi', label: 'Kinerja Teknisi', icon: Users },
        ...(showScheduled ? [{ value: 'jadwal' as const, label: 'Jadwal Kirim', icon: CalendarClock }] : []),
    ];

    if (!scopeReady) return <p role="status">{authUser ? 'Site akun belum tersedia' : 'Memuat konteks akun…'}</p>;

    return (
        <>
            <div className="res-page mg-page rep-page">
                <ResHead icon={ChartColumn} tone="green" title="Laporan" description="Ringkasan layanan TI, kinerja teknisi, dan laporan yang dikirim terjadwal" />
                <div className="mb-4"><MgTabs label="Jenis laporan" options={tabs} value={activeTab} onChange={setActiveTab} /></div>

                {activeTab !== 'jadwal' && (
                    <>
                        <div className="res-filters rep-filters">
                            <PeriodPop value={period} onChange={setPeriod} />
                            {crossSite ? (
                                <>
                                    <SiteSelector mode="single" variant="pop" selectedSiteIds={siteId ? [siteId] : []}
                                        onSelectionChange={(ids) => setSiteSelection({ actor: actorKey, siteId: ids[0] ?? null })} />
                                    {siteId && <button type="button" className="res-tag" onClick={() => setSiteSelection({ actor: actorKey, siteId: null })}>Semua site</button>}
                                </>
                            ) : (
                                <SiteSelector mode="single" variant="pop" disabled selectedSiteIds={siteId ? [siteId] : []} onSelectionChange={() => undefined} />
                            )}
                            <TeamPop locked={lockedTeam} value={selectedTeam} onChange={setSelectedTeam} />
                            <span className="res-spacer" />
                            <ExportMenu pdfName={pdf.name} disabled={exporting || isLoading || !overview}
                                onPreview={() => pdfPreview.openPreview(pdfUrl, pdf.file, pdf.title)}
                                onPdf={() => downloadFile(pdfUrl, pdf.file, `PDF ${pdf.name}`)}
                                excelName={excel.name} onExcel={() => downloadFile(excel.url, excel.file, `Excel ${excel.name}`)} />
                        </div>
                        <p className="rep-scope">
                            {overview ? <><b>{overview.scopeLabel}</b> · {overview.period.label}{overview.periodInProgress ? `, data sampai ${timeOf(overview.generatedAt)}` : ''} · dibandingkan dengan {overview.previousPeriod.label}</> : 'Memuat…'}
                            <span className="rep-scope-note">{COHORT}.</span>
                        </p>
                        {error && <MgBanner tone="crit" icon={AlertTriangle} title="Laporan gagal dimuat">Coba muat ulang halaman. Kalau masih gagal, periksa koneksi ke server.</MgBanner>}
                    </>
                )}

                <MgPanel key={activeTab} dir={tabDir} label={String(tabs.find((t) => t.value === activeTab)?.label ?? '')}>
                    {activeTab === 'ringkasan' && <SummaryTab o={overview} loading={isLoading} />}
                    {activeTab === 'teknisi' && <AgentsTab o={overview} loading={isLoading} />}
                    {showScheduled && activeTab === 'jadwal' && (
                        <ScheduledReportsTab canManage={['ADMIN', 'MANAGER'].includes(authUser?.role || '')} currentSiteId={authUser?.siteId} />
                    )}
                </MgPanel>
            </div>

            {pdfPreview.previewConfig && (
                <PDFPreviewModal isOpen={pdfPreview.isOpen} onClose={pdfPreview.closePreview}
                    pdfUrl={pdfPreview.previewConfig.url} filename={pdfPreview.previewConfig.filename} title={pdfPreview.previewConfig.title} />
            )}
        </>
    );
};

export default BentoReportsPage;
