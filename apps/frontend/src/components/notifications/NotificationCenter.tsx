import React, { useMemo } from 'react';
import { Link } from 'react-router-dom';
import {
    Bell, CalendarClock, Check, CheckCheck, FileKey2, History, Inbox, ListChecks, MonitorSmartphone,
    Search, Settings, Siren, Ticket, Trash2, Video, Volume2, VolumeX, X,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ResEmpty, ResHead, ResPager, ResSearch, ResSkeletonRows } from '@/components/resources/ResourceParts';
import { MgBanner } from '@/components/management/MgmtParts';
import { DashSeg } from '@/features/dashboard/components/DashboardParts';
import { NotificationCategory } from './types/notification.types';
import { useNotificationCenter } from '../../features/notifications/hooks/useNotificationCenter';
import { NotificationRow } from './NotificationRow';
import './notification-center.css';
import { BrowserNotificationStatus } from './BrowserNotificationStatus';
import { groupNotificationsByDate } from './utils/notification.utils';

export const NotificationCenter: React.FC = () => {
    const {
        // State
        activeTab, setActiveTab,
        readFilter, setReadFilter,
        searchQuery, setSearchQuery,
        isSelectionMode, setIsSelectionMode,
        selectedIds,
        currentPage, setCurrentPage,
        pageSize,
        soundEnabled,

        // Data & Mutations
        visibleNotifications,
        total,
        isLoading,
        isFetching,
        categoryCounts,
        totalCategoryCounts,
        markAllAsReadMutation,

        // Actions
        handleToggleSelect,
        handleSelectAll,
        handleBulkDelete,
        handleBulkMarkAsRead,
        handleMarkAsRead,
        handleDelete,
        toggleSound,
        handleViewDetails,
        unacknowledgedCriticalCount,
        handleAcknowledge,
        isAcknowledgePending,
    } = useNotificationCenter();

    const groupedNotifications = useMemo(() => groupNotificationsByDate(visibleNotifications), [visibleNotifications]);
    const moreCountOf = (id: string) => (visibleNotifications.find(row => row.id === id)?.groupIds.length ?? 1) - 1;
    
    const totalPages = Math.ceil(total / pageSize);
    const totalUnread = (categoryCounts?.CATEGORY_TICKET || 0) + 
                       (categoryCounts?.CATEGORY_RENEWAL || 0) + 
                       (categoryCounts?.CATEGORY_HARDWARE || 0) + 
                       (categoryCounts?.CATEGORY_ZOOM || 0) + 
                       (categoryCounts?.CATEGORY_EFORM || 0);

    const systemTotal = (totalCategoryCounts?.CATEGORY_TICKET || 0) + 
                       (totalCategoryCounts?.CATEGORY_RENEWAL || 0) + 
                       (totalCategoryCounts?.CATEGORY_HARDWARE || 0) + 
                       (totalCategoryCounts?.CATEGORY_ZOOM || 0) + 
                       (totalCategoryCounts?.CATEGORY_EFORM || 0);

    const getFilterCount = (filter: 'all' | 'unread' | 'read') => {
        let currentTotal = systemTotal;
        let currentUnread = totalUnread;

        if (activeTab !== 'all') {
            const catField = activeTab === 'tickets' ? 'CATEGORY_TICKET' 
                            : activeTab === 'hardware' ? 'CATEGORY_HARDWARE'
                            : activeTab === 'renewals' ? 'CATEGORY_RENEWAL'
                            : activeTab === 'zoom' ? 'CATEGORY_ZOOM'
                            : 'CATEGORY_EFORM';
            currentTotal = totalCategoryCounts?.[catField as NotificationCategory] || 0;
            currentUnread = categoryCounts?.[catField as NotificationCategory] || 0;
        }

        if (filter === 'unread') return currentUnread;
        if (filter === 'read') return currentTotal - currentUnread;
        return currentTotal; // 'all'
    };

    const DAY_LABEL: Readonly<Record<string, string>> = {
        Today: 'Hari ini', Yesterday: 'Kemarin', 'Earlier This Week': 'Minggu ini', 'Earlier This Month': 'Bulan ini', Earlier: 'Sebelumnya',
    };
    // Tile tones follow the row icon hues (DESIGN.md: distinct per item, never purple).
    const categories: readonly { key: typeof activeTab; label: string; icon: React.ElementType; tone: string; cat?: NotificationCategory }[] = [
        { key: 'all', label: 'Semua', icon: Inbox, tone: 'navy' },
        { key: 'tickets', label: 'Tiket', icon: Ticket, tone: 'blue', cat: NotificationCategory.CATEGORY_TICKET },
        { key: 'hardware', label: 'Hardware', icon: MonitorSmartphone, tone: 'orange', cat: NotificationCategory.CATEGORY_HARDWARE },
        { key: 'renewals', label: 'Renewal', icon: CalendarClock, tone: 'brown', cat: NotificationCategory.CATEGORY_RENEWAL },
        { key: 'zoom', label: 'Zoom', icon: Video, tone: 'teal', cat: NotificationCategory.CATEGORY_ZOOM },
        { key: 'eform', label: 'E-Form', icon: FileKey2, tone: 'mint', cat: NotificationCategory.CATEGORY_EFORM },
    ];
    const READ_LABEL = { all: 'Semua', unread: 'Belum dibaca', read: 'Sudah dibaca' } as const;
    const exitSelection = () => { setIsSelectionMode(false); if (selectedIds.size > 0) handleSelectAll(); };

    const soundLabel = soundEnabled ? 'Matikan suara notifikasi' : 'Nyalakan suara notifikasi';
    const selectLabel = isSelectionMode ? 'Selesai memilih' : 'Pilih beberapa notifikasi';

    return (
        <div className="res-page mg-page nc-page xm-calm">
            <ResHead icon={Bell} tone="red" title="Notification Center" description="Semua pemberitahuan tiket, hardware, renewal, Zoom, dan E-Form"
                actions={(
                    <>
                        <BrowserNotificationStatus variant="pill" />
                        <span className="nc-sep" aria-hidden="true" />
                        <Button variant="soft" size="icon" onClick={toggleSound} aria-pressed={soundEnabled} aria-label={soundLabel} title={soundLabel}>
                            {soundEnabled ? <Volume2 aria-hidden="true" /> : <VolumeX aria-hidden="true" />}
                        </Button>
                        <Button variant="soft" size="icon" asChild>
                            <Link to="/settings/notifications" aria-label="Pengaturan notifikasi" title="Pengaturan notifikasi"><Settings aria-hidden="true" /></Link>
                        </Button>
                        <Button variant="soft" size="icon" className="nc-toggle" aria-pressed={isSelectionMode} aria-label={selectLabel} title={selectLabel}
                            onClick={() => (isSelectionMode ? exitSelection() : setIsSelectionMode(true))}>
                            <ListChecks aria-hidden="true" />
                        </Button>
                        <Button variant="soft" size="icon" asChild>
                            <Link to="/notifications/history" aria-label="Riwayat Notifikasi" title="Buka riwayat notifikasi lengkap"><History aria-hidden="true" /></Link>
                        </Button>
                        <Button variant="primary" onClick={() => markAllAsReadMutation.mutate()} disabled={totalUnread === 0} loading={markAllAsReadMutation.isPending}
                            title={totalUnread === 0 ? 'Semua notifikasi sudah dibaca' : undefined}>
                            {!markAllAsReadMutation.isPending && <CheckCheck aria-hidden="true" />}Tandai semua dibaca
                        </Button>
                    </>
                )} />

            {unacknowledgedCriticalCount > 0 && (
                <MgBanner tone="crit" icon={Siren} title={`${unacknowledgedCriticalCount} notifikasi kritis belum dikonfirmasi`}
                    actions={<Button variant="soft" onClick={() => { setReadFilter('all'); setActiveTab('all'); }}>Lihat</Button>}>
                    Konfirmasi setelah Anda menindaklanjuti.
                </MgBanner>
            )}
            {/* Only the states that need a step show here; the healthy state is the pill in the header. */}
            <BrowserNotificationStatus variant="problems" />

            <div className="nc-layout">
                <nav className="nc-nav" aria-label="Kategori notifikasi">
                    {categories.map((c) => {
                        const unread = c.cat ? categoryCounts?.[c.cat] || 0 : totalUnread;
                        const all = c.cat ? totalCategoryCounts?.[c.cat] || 0 : systemTotal;
                        const Icon = c.icon;
                        return (
                            <button key={c.key} type="button" className="nc-nav-item" aria-current={activeTab === c.key ? 'true' : undefined}
                                aria-label={`${c.label}: ${unread} belum dibaca dari ${all}`} onClick={() => setActiveTab(c.key)}>
                                <span className="nav-tile" data-tone={c.tone} data-size="primary"><Icon aria-hidden="true" /></span>
                                <span className="nc-nav-label">{c.label}</span>
                                {unread > 0 && <span className="nc-nav-unread">{unread}</span>}
                                <span className="nc-nav-count">{all}</span>
                            </button>
                        );
                    })}
                    <p className="nc-nav-foot">{totalUnread} belum dibaca di semua kategori</p>
                </nav>

                <div className="nc-col">
                    <div className="res-filters">
                        <ResSearch id="notif-search" value={searchQuery} onChange={setSearchQuery} placeholder="Filter notifikasi…" label="Filter notifikasi" />
                        <DashSeg aria-label="Status baca" value={readFilter} onChange={setReadFilter}
                            options={(['all', 'unread', 'read'] as const).map((f) => ({ value: f, label: `${READ_LABEL[f]} ${getFilterCount(f)}` }))} />
                        {isFetching && !isLoading && <span className="res-muted text-xs" role="status">Memuat…</span>}
                    </div>

                    {isLoading ? (
                        <div className="nc-list"><ResSkeletonRows rows={5} /></div>
                    ) : visibleNotifications.length === 0 ? (
                        <div className="res-table">
                            <ResEmpty icon={searchQuery ? Search : Inbox} title={searchQuery ? 'Tidak ada hasil' : readFilter === 'unread' ? 'Semua sudah dibaca' : 'Belum ada notifikasi'}
                                cta={searchQuery
                                    ? <Button variant="subtle" onClick={() => setSearchQuery('')}>Hapus pencarian</Button>
                                    : readFilter === 'unread' ? <Button variant="subtle" onClick={() => setReadFilter('all')}>Lihat semua</Button> : undefined}>
                                {searchQuery ? `Tidak ada notifikasi yang cocok dengan "${searchQuery}".` : 'Tidak ada notifikasi untuk filter ini.'}
                            </ResEmpty>
                        </div>
                    ) : Object.entries(groupedNotifications).map(([dateGroup, items]) => items.length > 0 && (
                        <React.Fragment key={dateGroup}>
                            <div className="nc-day"><span>{DAY_LABEL[dateGroup] ?? dateGroup}</span><small>{items.length} notifikasi</small></div>
                            <section className="nc-list" aria-label={DAY_LABEL[dateGroup] ?? dateGroup}>
                                {items.map((notification) => (
                                    <NotificationRow
                                        key={notification.id}
                                        notification={notification}
                                        isSelectionMode={isSelectionMode}
                                        isSelected={selectedIds.has(notification.id)}
                                        onSelect={handleToggleSelect}
                                        onDelete={handleDelete}
                                        onMarkRead={handleMarkAsRead}
                                        onViewDetails={handleViewDetails}
                                        onAcknowledge={handleAcknowledge}
                                        isAcknowledgePending={isAcknowledgePending}
                                        moreCount={moreCountOf(notification.id)}
                                    />
                                ))}
                            </section>
                        </React.Fragment>
                    ))}

                    {!isLoading && total > pageSize && (
                        <div className="res-foot nc-pager">
                            <span>Halaman {currentPage} dari {totalPages}</span>
                            <ResPager page={currentPage} totalPages={totalPages} disabled={isFetching} onChange={setCurrentPage} />
                        </div>
                    )}
                </div>
            </div>

            {isSelectionMode && selectedIds.size > 0 && (
                <div className="mg-bulkbar" role="toolbar" aria-label="Aksi notifikasi terpilih">
                    <span className="text-sm font-semibold">{selectedIds.size} dipilih</span>
                    <Button variant="soft" onClick={handleBulkMarkAsRead}><Check aria-hidden="true" />Tandai dibaca</Button>
                    <Button variant="danger" onClick={handleBulkDelete}><Trash2 aria-hidden="true" />Hapus</Button>
                    <button type="button" className="res-icon-btn" onClick={exitSelection} aria-label="Batalkan pilihan"><X aria-hidden="true" /></button>
                </div>
            )}
        </div>
    );
};

export default NotificationCenter;
