import React, { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowDown, ArrowUp, ArrowUpRight, ChevronRight, CircleCheck } from 'lucide-react';
import { TicketPill, PRIORITY_TONES, STATUS_TONES } from '@/components/ui/ticket-pill';
import { ResEmpty, ResRow, ResTable } from '@/components/resources/ResourceParts';
import { DashSeg, DASH_COLORS, PRIORITY_DOT, cssVars } from '@/features/dashboard/components/DashboardParts';
import type { AgentWorkloadDto } from '@/lib/api/workload.api';
import { WAITING_VENDOR, priorityLabel, statusLabel, titleCase } from './workloadParts';
import '../workload.css';

type Ticket = AgentWorkloadDto['activeTickets'][number];
type SortKey = 'number' | 'priority' | 'status';
type StatusFilter = 'ALL' | 'WORKING' | 'VENDOR';

const COLS = 'minmax(150px,.9fr) minmax(220px,2.2fr) minmax(110px,.8fr) 110px 140px 28px';
const PRIORITY_RANK: Readonly<Record<string, number>> = { CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3 };
const STATUS_RANK: Readonly<Record<string, number>> = { TODO: 0, IN_PROGRESS: 1, WAITING_VENDOR: 2 };
const LAST_RANK = 9;
const SORT_LABEL: Readonly<Record<SortKey, string>> = { number: 'No. Tiket', priority: 'Prioritas', status: 'Status' };

const compare = (key: SortKey) => (a: Ticket, b: Ticket): number => {
    if (key === 'priority') return (PRIORITY_RANK[a.priority?.toUpperCase()] ?? LAST_RANK) - (PRIORITY_RANK[b.priority?.toUpperCase()] ?? LAST_RANK);
    if (key === 'status') return (STATUS_RANK[a.status] ?? LAST_RANK) - (STATUS_RANK[b.status] ?? LAST_RANK);
    return a.ticketNumber.localeCompare(b.ticketNumber);
};

/** A sortable header cell; a plain span so ResTable gives it the columnheader role that aria-sort needs. */
const sortHead = (k: SortKey, sort: { key: SortKey; asc: boolean }, onSort: (k: SortKey) => void) => {
    const on = sort.key === k;
    const Arrow = sort.asc ? ArrowUp : ArrowDown;
    return (
        <span key={k} aria-sort={on ? (sort.asc ? 'ascending' : 'descending') : 'none'}>
            <button type="button" className={on ? 'wl-sort is-on' : 'wl-sort'} onClick={() => onSort(k)}>
                {SORT_LABEL[k]}{on && <Arrow aria-hidden="true" />}
            </button>
        </span>
    );
};

/** The agent's own tickets as a compact sortable table (replaces the inner scroll box). */
export const MyActiveTicketsTable: React.FC<{ tickets: Ticket[] }> = ({ tickets }) => {
    const navigate = useNavigate();
    const [filter, setFilter] = useState<StatusFilter>('ALL');
    const [sort, setSort] = useState<{ key: SortKey; asc: boolean }>({ key: 'priority', asc: true });

    const vendorCount = tickets.filter((t) => t.status === WAITING_VENDOR).length;
    const rows = useMemo(() => {
        const kept = tickets.filter((t) => filter === 'ALL' || (filter === 'VENDOR') === (t.status === WAITING_VENDOR));
        const sorted = [...kept].sort(compare(sort.key));
        return sort.asc ? sorted : sorted.reverse();
    }, [tickets, filter, sort]);
    const onSort = (key: SortKey) => setSort((s) => ({ key, asc: s.key === key ? !s.asc : true }));

    return (
        <ResTable label="Tiket sedang ditangani" cols={COLS} className="wl-my-tickets"
            tools={(
                <>
                    <h3>Tiket Sedang Ditangani ({tickets.length})</h3>
                    {tickets.length > 0 && (
                        <DashSeg small aria-label="Filter status tiket" value={filter} onChange={setFilter} options={[
                            { value: 'ALL', label: 'Semua' },
                            { value: 'WORKING', label: `Dikerjakan ${tickets.length - vendorCount}` },
                            { value: 'VENDOR', label: `Tunggu vendor ${vendorCount}` },
                        ]} />
                    )}
                    <span className="res-spacer" />
                    <Link to="/tickets" className="dash-more wl-more">Buka Tiket Saya<ArrowUpRight aria-hidden="true" /></Link>
                </>
            )}
            head={rows.length > 0 ? (
                <>
                    {sortHead('number', sort, onSort)}
                    <span>Judul</span><span>Kategori</span>
                    {sortHead('priority', sort, onSort)}
                    {sortHead('status', sort, onSort)}
                    <span><span className="sr-only">Buka</span></span>
                </>
            ) : undefined}>
            {tickets.length === 0 ? (
                <ResEmpty icon={CircleCheck} title="Antrean kosong">
                    Tidak ada tiket yang sedang Anda proses. Tiket baru akan ditugaskan otomatis.
                </ResEmpty>
            ) : rows.length === 0 ? (
                <ResEmpty icon={CircleCheck} title="Tidak ada tiket untuk filter ini" />
            ) : rows.map((t) => {
                const waiting = t.status === WAITING_VENDOR;
                const priority = t.priority?.toUpperCase();
                return (
                    <ResRow key={t.id} className="is-link" onClick={() => navigate(`/tickets/${t.id}`)}>
                        <span className="wl-tno">
                            <span className="dash-pdot" style={cssVars({ '--c': PRIORITY_DOT[priority] ?? DASH_COLORS.gray })} aria-hidden="true" />
                            <Link to={`/tickets/${t.id}`} onClick={(e) => e.stopPropagation()}>{t.ticketNumber}</Link>
                        </span>
                        <span className="res-cell res-wide-m" title={t.title}>{t.title}</span>
                        <span className="res-cell res-muted res-hide-m">{t.category ? titleCase(t.category.replace(/_/g, ' ')) : '—'}</span>
                        <span className="res-hide-m"><TicketPill tone={PRIORITY_TONES[priority] ?? 'neutral'}>{priorityLabel(t.priority)}</TicketPill></span>
                        <span className="wl-status-m" title={waiting ? 'Tunggu vendor, tidak dihitung poin' : undefined}>
                            <TicketPill tone={STATUS_TONES[t.status] ?? 'neutral'}>{statusLabel(t.status)}</TicketPill>
                        </span>
                        <ChevronRight className="wl-row-chev res-hide-m" aria-hidden="true" />
                    </ResRow>
                );
            })}
        </ResTable>
    );
};
