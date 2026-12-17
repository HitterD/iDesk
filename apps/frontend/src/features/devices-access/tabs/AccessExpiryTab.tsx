import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { AlertTriangle, CheckCircle2, Hourglass, KeyRound, Search, X } from 'lucide-react';
import { ConfirmationDialog } from '@/components/ui/ConfirmationDialog';
import { getApiErrorMessage } from '@/features/client/components/resolution/resolutionApi';
import { useAccessActions, useAccessView, type AccessGroup, type AccessItem, type AccessView } from '../api';
import { Kpi, type KpiTone } from '../Kpi';
import { AccessRow } from './access/AccessRow';
import { filterAccess, GROUP_EMPTY, GROUP_NAME, GROUP_ORDER, kindLabel, nextNonEmpty, showDay, timeline, type Timeline } from './access/accessFormat';

const KPIS: Array<{ group: AccessGroup; label: string; icon: typeof Hourglass; tone: KpiTone }> = [
    { group: 'soon', label: 'Segera berakhir (7 hari)', icon: Hourglass, tone: 'amber' },
    { group: 'expired', label: 'Kedaluwarsa, perlu dicabut', icon: AlertTriangle, tone: 'red' },
    { group: 'active', label: 'Aktif', icon: CheckCircle2, tone: 'green' },
    { group: 'permanent', label: 'Permanen', icon: KeyRound, tone: 'neutral' },
];

const wibToday = (): string => new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);

function TimelineHead({ tl }: { tl: Timeline }) {
    return (
        <div className="da-tl-head" aria-hidden="true">
            <span>Pemohon</span><span>Akses</span>
            <span className="da-tl-scale">
                {tl.months.map((m, i) => <i key={`${m}-${i}`}>{m}</i>)}
                <em className="da-tl-nowtag" style={{ left: `${tl.today}%` }}>Hari ini</em>
            </span>
            <span>Status</span><span />
        </div>
    );
}

/** Says why the list is empty and, where another group has accesses, offers to jump there. */
function EmptyGroup({ group, data, filtered, onGroup, onClear }: { group: AccessGroup; data: AccessView; filtered: boolean; onGroup: (g: AccessGroup) => void; onClear: () => void }) {
    if (filtered) {
        return <div className="da-empty" role="status"><p>Tidak ada akses yang cocok dengan pencarian ini.</p><button type="button" className="req-btn" onClick={onClear}>Hapus pencarian</button></div>;
    }
    const other = nextNonEmpty(group, data.counts);
    return (
        <div className="da-empty" role="status">
            <p>{GROUP_EMPTY[group]}</p>
            {other && <button type="button" className="req-btn" onClick={() => onGroup(other)}>Lihat {data.counts[other]} akses {GROUP_NAME[other]}</button>}
        </div>
    );
}

function useAccessHandlers() {
    const navigate = useNavigate();
    const { remind, revoke } = useAccessActions();
    const [reminded, setReminded] = useState<ReadonlySet<string>>(new Set());
    const [revoking, setRevoking] = useState<AccessItem | null>(null);
    const doRemind = (item: AccessItem) => remind.mutateAsync(item.eformId)
        .then(() => { setReminded((s) => new Set([...s, item.eformId])); toast.success(`Pengingat dikirim ke ${item.requesterName}`); })
        .catch((err) => toast.error(getApiErrorMessage(err, 'Gagal mengirim pengingat')));
    const doRevoke = (item: AccessItem) => revoke.mutateAsync(item.eformId)
        .then((made) => {
            setRevoking(null);
            toast.success(made?.ticketNumber ? `Tiket ${made.ticketNumber} dibuat untuk mencabut akses` : 'Tiket pencabutan akses dibuat', made?.ticketId ? { action: { label: 'Buka tiket', onClick: () => navigate(`/tickets/${made.ticketId}`) } } : undefined);
        })
        .catch((err) => toast.error(getApiErrorMessage(err, 'Gagal membuat tiket pencabutan')));
    return { reminded, revoking, setRevoking, doRemind, doRevoke, busy: remind.isPending || revoke.isPending, revokePending: revoke.isPending };
}

/** "Masa Berlaku Akses": KPI filters, search, and each access on a timeline with today marked. */
export function AccessExpiryTab({ today = wibToday() }: { today?: string }) {
    const [params] = useSearchParams();
    const asked = params.get('kelompok') as AccessGroup | null;
    const [group, setGroup] = useState<AccessGroup>(asked && GROUP_ORDER.includes(asked) ? asked : 'soon');
    const [query, setQuery] = useState('');
    const [kind, setKind] = useState('');
    const { data, isLoading, isError, refetch } = useAccessView(group);
    const h = useAccessHandlers();
    const tl = timeline(today);
    const items = data?.items ?? [];
    const shown = filterAccess(items, query, kind);
    const kinds = [...new Set(items.map((i) => i.kind))].sort();
    const clear = () => { setQuery(''); setKind(''); };
    const pick = (g: AccessGroup) => { setGroup(g); setKind(''); };

    return (
        <div className="da-access">
            <div className="da-kpis">
                {KPIS.map(({ group: g, label, icon, tone }) => (
                    <Kpi key={g} icon={icon} tone={tone} label={label} value={data?.counts[g] ?? 0} active={group === g} onClick={() => pick(g)} />
                ))}
            </div>
            <div className="da-filters">
                <label className="da-field"><Search aria-hidden="true" /><input aria-label="Cari pemohon" placeholder="Cari nama pemohon atau departemen" value={query} onChange={(e) => setQuery(e.target.value)} />
                    {query && <button type="button" className="da-field__x" aria-label="Hapus pencarian" onClick={() => setQuery('')}><X aria-hidden="true" /></button>}
                </label>
                <select aria-label="Filter jenis akses" value={kind} onChange={(e) => setKind(e.target.value)}>
                    <option value="">Semua jenis akses</option>
                    {kinds.map((k) => <option key={k} value={k}>{kindLabel(k)}</option>)}
                </select>
            </div>
            {isError && <p role="alert" className="da-alert">Gagal memuat daftar akses. <button type="button" className="req-btn" onClick={() => void refetch()}>Coba lagi</button></p>}
            <section className="da-card" aria-label={`Akses ${GROUP_NAME[group]}`}>
                <TimelineHead tl={tl} />
                {isLoading && <p aria-busy="true" className="da-muted da-cpad">Memuat…</p>}
                {data && shown.length === 0 && <EmptyGroup group={group} data={data} filtered={items.length > 0} onGroup={pick} onClear={clear} />}
                <ul className="da-tl-rows">
                    {shown.map((item) => (
                        <AccessRow key={item.eformId} item={item} tl={tl} reminded={h.reminded.has(item.eformId)} busy={h.busy} onRemind={(i) => void h.doRemind(i)} onRevoke={h.setRevoking} />
                    ))}
                </ul>
                {shown.length > 0 && shown.length < items.length && <p className="da-shown">Menampilkan {shown.length} dari {items.length} akses</p>}
            </section>
            <ConfirmationDialog isOpen={Boolean(h.revoking)} title="Buat tiket pencabutan akses?" variant="destructive" appearance="ticket"
                description={h.revoking ? `Akses ${kindLabel(h.revoking.kind)} milik ${h.revoking.requesterName} berakhir ${h.revoking.endDate ? showDay(h.revoking.endDate) : '-'}. Tiket IT Support akan dibuat supaya aksesnya dicabut.` : ''}
                confirmText="Buat tiket" cancelText="Batal" isLoading={h.revokePending}
                onCancel={() => h.setRevoking(null)} onConfirm={() => { if (h.revoking) void h.doRevoke(h.revoking); }} />
        </div>
    );
}
