import React, { useState, useMemo } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
    Clock, Plus, History, Pencil, Trash2,
    CalendarClock, CalendarPlus, AlertCircle, Loader2, Mail, Send,
} from 'lucide-react';
import api from '@/lib/api';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { MgStat, MgSwitch } from '@/components/management/MgmtParts';
import { ResBub, ResEmpty, ResSearch, ResSkeletonRows, ResRow, ResTable } from '@/components/resources/ResourceParts';
import { DashSeg } from '@/features/dashboard/components/DashboardParts';
import { ConfirmationDialog } from '@/components/ui/ConfirmationDialog';
import {
    executionLabel,
    ScheduledReportConfig,
    ReportType,
} from './types';
import { reportTeamLabel } from '../../reportTeams';
import { ScheduledReportModal } from './ScheduledReportModal';
import { ScheduledExecutionHistoryModal } from './ScheduledExecutionHistoryModal';
import { formatDistanceToNow, format, isToday, isTomorrow } from 'date-fns';
import { id as idLocale } from 'date-fns/locale';

interface ScheduledReportsTabProps {
    canManage: boolean;
    currentSiteId?: string;
}

/** Name (type · team), schedule, site, recipients, switch, next send, last send and how it went, actions. */
const SCHED_COLS = 'minmax(200px,1.6fr) minmax(150px,1fr) 64px 92px 56px minmax(130px,.9fr) minmax(150px,1fr) 128px';

const REPORT_TYPE_LABEL: Record<ReportType, string> = { MONTHLY_SUMMARY: 'Ringkasan', AGENT_PERFORMANCE: 'Kinerja teknisi', TICKET_VOLUME: 'Volume tiket' };
const SCHEDULE_LABEL: Record<string, string> = { DAILY: 'Setiap hari', WEEKLY: 'Setiap Senin', MONTHLY: 'Setiap tanggal 1' };
/** "Hari ini 16.00", "Besok 08.00" or "Sen, 21 Des 08.00". */
const fullWhen = (iso: string): string => {
    const d = new Date(iso);
    const hm = format(d, 'HH.mm', { locale: idLocale });
    if (isToday(d)) return `Hari ini ${hm}`;
    if (isTomorrow(d)) return `Besok ${hm}`;
    return format(d, 'EEE, d MMM HH.mm', { locale: idLocale });
};
const whenLabel = (iso: string): string => {
    const d = new Date(iso);
    return isToday(d) ? 'Hari ini' : isTomorrow(d) ? 'Besok' : format(d, 'd MMM', { locale: idLocale });
};

export const ScheduledReportsTab: React.FC<ScheduledReportsTabProps> = ({
    canManage,
    currentSiteId,
}) => {
    const queryClient = useQueryClient();

    // Modals state
    const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
    const [editingConfig, setEditingConfig] = useState<ScheduledReportConfig | null>(null);
    const [historyModalConfig, setHistoryModalConfig] = useState<ScheduledReportConfig | null>(null);

    // Delete confirmation state
    const [configToDelete, setConfigToDelete] = useState<ScheduledReportConfig | null>(null);
    const [configToSend, setConfigToSend] = useState<ScheduledReportConfig | null>(null);

    // Filters state
    const [searchQuery, setSearchQuery] = useState('');
    const [statusFilter, setStatusFilter] = useState<'ALL' | 'ACTIVE' | 'PAUSED'>('ALL');

    // Triggering state tracker for individual configs
    const [triggeringId, setTriggeringId] = useState<string | null>(null);

    // Fetch Scheduled Configs
    const {
        data: configsData,
        isLoading,
        isError,
    } = useQuery<{ success: boolean; data: ScheduledReportConfig[] }>({
        queryKey: ['reports', 'scheduled'],
        queryFn: async () => {
            const response = await api.get('/reports/scheduled');
            return response.data;
        },
        staleTime: 30000,
    });

    const scheduledConfigs = configsData?.data || [];

    // Fetch Sites for resolving site names if needed
    const { data: sitesData = [] } = useQuery<Array<{ id: string; code: string; name: string }>>({
        queryKey: ['sites-active'],
        queryFn: async () => {
            const res = await api.get('/sites/active');
            return res.data;
        },
        staleTime: 5 * 60 * 1000,
    });

    const siteMap = useMemo(() => {
        const map = new Map<string, { code: string; name: string }>();
        sitesData.forEach((s) => map.set(s.id, s));
        return map;
    }, [sitesData]);

    // Mutations
    const createMutation = useMutation({
        mutationFn: async (payload: any) => {
            const res = await api.post('/reports/scheduled', payload);
            return res.data;
        },
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['reports', 'scheduled'] });
            toast.success('Jadwal kirim dibuat');
            setIsCreateModalOpen(false);
            setEditingConfig(null);
        },
        onError: (error: any) => {
            toast.error(error?.response?.data?.message || 'Jadwal gagal dibuat');
        },
    });

    const updateMutation = useMutation({
        mutationFn: async ({ id, payload }: { id: string; payload: any }) => {
            const res = await api.patch(`/reports/scheduled/${id}`, payload);
            return res.data;
        },
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['reports', 'scheduled'] });
            toast.success('Jadwal kirim disimpan');
            setIsCreateModalOpen(false);
            setEditingConfig(null);
        },
        onError: (error: any) => {
            toast.error(error?.response?.data?.message || 'Jadwal gagal disimpan');
        },
    });

    const toggleMutation = useMutation({
        mutationFn: async ({ id, isActive }: { id: string; isActive: boolean }) => {
            const res = await api.patch(`/reports/scheduled/${id}/toggle`, { isActive });
            return res.data;
        },
        onSuccess: (_, variables) => {
            queryClient.invalidateQueries({ queryKey: ['reports', 'scheduled'] });
            toast.success(`Jadwal ${variables.isActive ? 'diaktifkan' : 'dijeda'}`);
        },
        onError: (error: any) => {
            toast.error(error?.response?.data?.message || 'Gagal mengubah status');
        },
    });

    const deleteMutation = useMutation({
        mutationFn: async (id: string) => {
            const res = await api.delete(`/reports/scheduled/${id}`);
            return res.data;
        },
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['reports', 'scheduled'] });
            toast.success('Jadwal kirim dihapus');
            setConfigToDelete(null);
        },
        onError: (error: any) => {
            toast.error(error?.response?.data?.message || 'Jadwal gagal dihapus');
        },
    });

    const triggerMutation = useMutation({
        mutationFn: async (id: string) => {
            setTriggeringId(id);
            const res = await api.post(`/reports/scheduled/${id}/trigger`);
            return res.data;
        },
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['reports', 'scheduled'] });
            queryClient.invalidateQueries({ queryKey: ['reports', 'scheduled', 'executions'] });
            toast.success('Laporan sedang dikirim. Hasilnya muncul di riwayat kirim sebentar lagi.');
        },
        onError: (error: any) => {
            toast.error(error?.response?.data?.message || 'Gagal mengirim laporan');
        },
        onSettled: () => {
            setTriggeringId(null);
        },
    });

    // Stats calculations
    const totalCount = scheduledConfigs.length;
    const activeCount = scheduledConfigs.filter((c) => c.isActive).length;
    const failedCount = scheduledConfigs.filter((c) => c.lastExecution?.status === 'FAILED').length;
    const queuedCount = scheduledConfigs.filter((c) => (c.lastExecution?.pendingCount ?? 0) > 0).length;
    const nextRun = scheduledConfigs.map((c) => c.nextRunAt).filter((d): d is string => !!d).sort()[0] ?? null;

    // Filtered configs
    const filteredConfigs = useMemo(() => {
        return scheduledConfigs.filter((c) => {
            if (statusFilter === 'ACTIVE' && !c.isActive) return false;
            if (statusFilter === 'PAUSED' && c.isActive) return false;

            if (searchQuery.trim()) {
                const q = searchQuery.toLowerCase();
                const site = siteMap.get(c.siteId);
                const matchesName = c.name.toLowerCase().includes(q);
                const matchesSite = site ? site.name.toLowerCase().includes(q) || site.code.toLowerCase().includes(q) : false;
                const matchesType = REPORT_TYPE_LABEL[c.reportType].toLowerCase().includes(q);
                if (!matchesName && !matchesSite && !matchesType) return false;
            }

            return true;
        });
    }, [scheduledConfigs, statusFilter, searchQuery, siteMap]);

    // Helpers
    const handleOpenCreate = () => {
        setEditingConfig(null);
        setIsCreateModalOpen(true);
    };

    const handleOpenEdit = (config: ScheduledReportConfig) => {
        setEditingConfig(config);
        setIsCreateModalOpen(true);
    };

    const handleSaveConfig = (payload: any) => {
        if (editingConfig) {
            updateMutation.mutate({ id: editingConfig.id, payload });
        } else {
            createMutation.mutate(payload);
        }
    };

    const filtering = !!searchQuery || statusFilter !== 'ALL';

    return (
        <div>
            <section className="res-stats is-four" aria-label="Ringkasan jadwal">
                <MgStat icon={Clock} tone="blue" label="Jadwal aktif" value={<>{activeCount}<small className="text-sm font-medium text-[var(--td-text-3)]"> / {totalCount}</small></>} sub="dikirim otomatis lewat email" />
                <MgStat icon={CalendarClock} tone="navy" label="Kirim berikutnya" value={nextRun ? whenLabel(nextRun) : '—'} sub={nextRun ? fullWhen(nextRun) : 'tidak ada jadwal aktif'} />
                <MgStat icon={AlertCircle} tone={failedCount ? 'red' : 'green'} attention={failedCount > 0} label="Gagal terakhir kali" value={failedCount} zero={failedCount === 0}
                    sub={failedCount ? 'buka riwayat untuk melihat sebabnya' : queuedCount ? `${queuedCount} jadwal masih dalam proses` : 'semua kiriman terakhir berhasil'} />
                <MgStat icon={Mail} tone="green" label="Penerima" value={scheduledConfigs.reduce((n, c) => n + c.recipientUserIds.length, 0)} sub="jumlah penerima di semua jadwal" />
            </section>

            <ResTable label="Jadwal kirim" cols={SCHED_COLS} colsMobile="minmax(0,1fr) auto"
                tools={(
                    <>
                        <h3>Jadwal kirim</h3>
                        <span className="res-spacer" />
                        {canManage && <Button variant="soft" onClick={handleOpenCreate}><CalendarPlus aria-hidden="true" />Jadwal baru</Button>}
                    </>
                )}
                subTools={(
                    <>
                        <ResSearch id="sched-search" value={searchQuery} onChange={setSearchQuery} placeholder="Cari nama, site atau jenis laporan" label="Cari jadwal" />
                        <DashSeg aria-label="Status jadwal" value={statusFilter} onChange={setStatusFilter} options={[
                            { value: 'ALL', label: 'Semua' }, { value: 'ACTIVE', label: 'Aktif' }, { value: 'PAUSED', label: 'Dijeda' },
                        ]} />
                    </>
                )}
                head={!isLoading && !isError && filteredConfigs.length > 0 ? (
                    <><span>Nama</span><span>Jadwal</span><span>Site</span><span>Penerima</span><span>Aktif</span><span>Kirim berikutnya</span><span>Terakhir dikirim</span><span className="is-right">Aksi</span></>
                ) : undefined}>
                {isLoading ? <ResSkeletonRows rows={3} /> : isError ? (
                    <ResEmpty icon={AlertCircle} title="Jadwal gagal dimuat">Muat ulang halaman untuk mencoba lagi.</ResEmpty>
                ) : filteredConfigs.length === 0 ? (
                    <ResEmpty icon={Clock} title={filtering ? 'Tidak ada jadwal yang cocok' : 'Belum ada jadwal kirim'}
                        cta={canManage && !filtering ? <Button variant="primary" onClick={handleOpenCreate}><Plus aria-hidden="true" />Buat jadwal pertama</Button> : undefined}>
                        {filtering
                            ? 'Ubah kata kunci atau pilihan status.'
                            : 'Kirim laporan otomatis lewat email ke manajemen dan teknisi, setiap hari, minggu atau bulan.'}
                    </ResEmpty>
                ) : filteredConfigs.map((cfg) => {
                    const siteInfo = siteMap.get(cfg.siteId);
                    const isTriggering = triggeringId === cfg.id;
                    const teamLabel = reportTeamLabel(cfg.targetTeam ?? (cfg.targetAgentCategory === 'REGULAR' ? 'OPS_SUPPORT' : cfg.targetAgentCategory === 'ORACLE' ? 'ORACLE_DEV' : null));
                    const last = cfg.lastExecution;
                    const lastAt = last?.executedAt ?? cfg.lastRunAt ?? null;
                    const recipients = cfg.recipientUserIds.length;
                    return (
                        <ResRow key={cfg.id} className="is-static">
                            <div className="res-tk">
                                <span className="res-tk-title">{cfg.name}</span>
                                <span className="res-tk-id" style={{ fontFamily: 'var(--font-sans)' }}>{REPORT_TYPE_LABEL[cfg.reportType] ?? cfg.reportType} · {teamLabel}</span>
                            </div>
                            <span className="res-cell res-hide-m" title="Waktu Indonesia Barat">{SCHEDULE_LABEL[cfg.schedule] ?? cfg.schedule}, <span className="font-mono">{cfg.sendTime}</span> WIB</span>
                            <span className="res-hide-m">{siteInfo || cfg.site ? <ResBub color="var(--dash-gray)" mono plain title={siteInfo?.name ?? cfg.site?.name}>{siteInfo?.code ?? cfg.site?.code ?? cfg.site?.name}</ResBub> : <span className="res-muted">—</span>}</span>
                            <span className="res-cell res-hide-m">{recipients} penerima</span>
                            <span>
                                <MgSwitch checked={cfg.isActive} label={`Aktifkan ${cfg.name}`} disabled={!canManage || toggleMutation.isPending}
                                    onChange={(checked) => { if (canManage) toggleMutation.mutate({ id: cfg.id, isActive: checked }); }} />
                            </span>
                            <span className="res-cell res-hide-m">{cfg.isActive ? (cfg.nextRunAt ? fullWhen(cfg.nextRunAt) : '—') : <span className="res-muted">Dijeda</span>}</span>
                            <span className="res-hide-m">
                                {lastAt ? (
                                    // Status and date on their own lines: together they do not fit the column.
                                    <span className="flex flex-col items-start gap-0.5">
                                        {last && (
                                            <ResBub color={last.status === 'FAILED' ? 'var(--dash-red)' : last.status === 'PARTIAL' ? 'var(--dash-orange)' : 'var(--dash-green)'}
                                                ink={last.status === 'FAILED' ? 'var(--dash-ink-red)' : last.status === 'PARTIAL' ? 'var(--dash-ink-orange)' : 'var(--dash-ink-green)'}
                                                title={last.errorMessage ?? formatDistanceToNow(new Date(lastAt), { addSuffix: true, locale: idLocale })}>
                                                {executionLabel(last.status, last.pendingCount)}
                                            </ResBub>
                                        )}
                                        <span className="res-tk-id" style={{ fontFamily: 'var(--font-sans)' }}>{format(new Date(lastAt), 'd MMM, HH.mm', { locale: idLocale })}</span>
                                    </span>
                                ) : <span className="res-muted">Belum pernah</span>}
                            </span>
                            <span className="res-acts res-wide-m" role="group" aria-label={`Aksi ${cfg.name}`}>
                                <button type="button" className="res-icon-btn" onClick={() => setHistoryModalConfig(cfg)} title="Riwayat kirim" aria-label={`Riwayat kirim ${cfg.name}`}><History aria-hidden="true" /></button>
                                {canManage && (
                                    <>
                                        <button type="button" className="res-icon-btn" onClick={() => setConfigToSend(cfg)} disabled={isTriggering || triggerMutation.isPending || recipients === 0}
                                            title="Kirim sekarang" aria-label={`Kirim sekarang ${cfg.name}`} aria-busy={isTriggering || undefined}>
                                            {isTriggering ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Send aria-hidden="true" />}
                                        </button>
                                        <button type="button" className="res-icon-btn" onClick={() => handleOpenEdit(cfg)} title="Ubah jadwal" aria-label={`Ubah ${cfg.name}`}><Pencil aria-hidden="true" /></button>
                                        <button type="button" className="res-icon-btn is-danger" onClick={() => setConfigToDelete(cfg)} title="Hapus jadwal" aria-label={`Hapus ${cfg.name}`}><Trash2 aria-hidden="true" /></button>
                                    </>
                                )}
                            </span>
                        </ResRow>
                    );
                })}
            </ResTable>

            {/* Create / Edit Modal */}
            <ScheduledReportModal
                isOpen={isCreateModalOpen}
                onClose={() => {
                    setIsCreateModalOpen(false);
                    setEditingConfig(null);
                }}
                editingConfig={editingConfig}
                currentSiteId={currentSiteId}
                onSave={handleSaveConfig}
                isSaving={createMutation.isPending || updateMutation.isPending}
            />

            {/* Execution History Modal */}
            {historyModalConfig && (
                <ScheduledExecutionHistoryModal
                    config={historyModalConfig}
                    onClose={() => setHistoryModalConfig(null)}
                />
            )}

            {/* Delete Confirmation Dialog */}
            <ConfirmationDialog
                isOpen={!!configToDelete}
                title="Hapus jadwal kirim?"
                description={`"${configToDelete?.name}" tidak akan dikirim lagi. Riwayat kirimnya ikut terhapus.`}
                confirmText="Hapus jadwal"
                cancelText="Batal"
                variant="destructive"
                onConfirm={() => {
                    if (configToDelete) {
                        deleteMutation.mutate(configToDelete.id);
                    }
                }}
                onCancel={() => setConfigToDelete(null)}
                isLoading={deleteMutation.isPending}
            />

            {/* Send-now confirmation: it emails every recipient straight away */}
            <ConfirmationDialog
                isOpen={!!configToSend}
                title="Kirim laporan sekarang?"
                description={configToSend ? `"${configToSend.name}" langsung dikirim lewat email ke ${configToSend.recipientUserIds.length} penerima, di luar jadwalnya.` : ''}
                confirmText="Kirim sekarang"
                cancelText="Batal"
                onConfirm={() => {
                    if (configToSend) triggerMutation.mutate(configToSend.id);
                    setConfigToSend(null);
                }}
                onCancel={() => setConfigToSend(null)}
                isLoading={triggerMutation.isPending}
            />
        </div>
    );
};
