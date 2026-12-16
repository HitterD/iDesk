import React, { useState } from 'react';
import { Button } from '@/components/ui/button';
import { SetEmpty, SetGroup, SetStatus, SetTable, SetTd, SetTr, type SetTone } from '@/features/settings/components/SettingsLayout';
import { useAllBookings } from '../hooks';
import { CancelBookingModal } from '../components/CancelBookingModal';
import type { ZoomBooking } from '../types';

const PER_PAGE = 10;
const STATUS: Record<ZoomBooking['status'], { tone: SetTone; text: string }> = {
    CONFIRMED: { tone: 'blue', text: 'Terkonfirmasi' },
    PENDING: { tone: 'orange', text: 'Menunggu' },
    CANCELLED: { tone: 'gray', text: 'Dibatalkan' },
};
const dateText = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString('id-ID', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });

export const ZoomBookings: React.FC = () => {
    const [page, setPage] = useState(1);
    const [cancelling, setCancelling] = useState<ZoomBooking | null>(null);
    const { data, isLoading, refetch } = useAllBookings({ page, limit: PER_PAGE });
    const rows = data?.data ?? [];
    const pages = data?.total ? Math.ceil(data.total / PER_PAGE) : 1;

    return (
        <SetGroup flush title="Semua booking" sub={data?.total ? `${data.total.toLocaleString('id-ID')} booking` : undefined}
            actions={pages > 1 && (
                <span className="set-days">
                    <Button variant="subtle" size="sm" onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={page === 1}>Sebelumnya</Button>
                    <span className="tabular-nums">{page} / {pages}</span>
                    <Button variant="subtle" size="sm" onClick={() => setPage((p) => Math.min(pages, p + 1))} disabled={page === pages}>Berikutnya</Button>
                </span>
            )}>
            {isLoading ? <SetEmpty>Memuat booking…</SetEmpty> : rows.length === 0 ? <SetEmpty>Belum ada booking.</SetEmpty> : (
                <SetTable cols="minmax(200px,1.8fr) minmax(120px,1fr) minmax(150px,1.1fr) minmax(130px,1fr) 120px 90px" label="Booking Zoom"
                    head={['Meeting', 'Akun', 'Waktu', 'Pemesan', 'Status', '']}>
                    {rows.map((b) => {
                        const s = STATUS[b.status] ?? { tone: 'gray' as const, text: b.status };
                        return (
                            <SetTr key={b.id} muted={b.status === 'CANCELLED'}>
                                <SetTd label="Meeting" main>{b.title}{b.isExternal && <span className="tm-tag">dari Zoom</span>}</SetTd>
                                <SetTd label="Akun"><span className="tm-name" style={{ ['--c' as string]: b.zoomAccount?.colorHex }}><span className="dash-pdot" />{b.zoomAccount?.name ?? '—'}</span></SetTd>
                                <SetTd label="Waktu"><span className="set-two"><span>{dateText(b.bookingDate)}</span><small className="tabular-nums">{b.startTime}–{b.endTime}</small></span></SetTd>
                                <SetTd label="Pemesan">{b.bookedBy?.fullName || b.bookedByUser?.fullName || '—'}</SetTd>
                                <SetTd label="Status"><SetStatus tone={s.tone}>{s.text}</SetStatus></SetTd>
                                <SetTd end>{!b.isExternal && b.status !== 'CANCELLED' && <Button variant="subtle" size="sm" onClick={() => setCancelling(b)}>Batalkan</Button>}</SetTd>
                            </SetTr>
                        );
                    })}
                </SetTable>
            )}
            {cancelling && <CancelBookingModal isOpen onClose={() => setCancelling(null)} booking={cancelling} onSuccess={() => refetch()} />}
        </SetGroup>
    );
};
