import { Link, useNavigate } from 'react-router-dom';
import { AlertTriangle, CheckCircle2, ChevronRight, Laptop, Package, Wrench } from 'lucide-react';
import { useAccessView, useCenterSummary, useScheduleWeek, type CenterSummary } from '../api';
import { Kpi } from '../Kpi';
import { mondayOf } from '../rules';

/** The phases of a running hardware request, in the order a request goes through them. */
const PHASE_LABEL: Record<string, string> = {
    SUBMITTED: 'Menunggu review', UNDER_REVIEW: 'Review / persetujuan', APPROVED: 'Disetujui', PROCUREMENT: 'Pembelian', AWAITING_DELIVERY: 'Menunggu barang',
    INSTALLATION: 'Pemasangan', AWAITING_USER_CONFIRMATION: 'Konfirmasi pemohon',
};
const PHASE_TONE: Record<string, string> = { PROCUREMENT: 'c-amber', AWAITING_DELIVERY: 'c-amber', INSTALLATION: 'c-sky', AWAITING_USER_CONFIRMATION: 'c-green' };
const PHASE_ORDER = Object.keys(PHASE_LABEL);
const wibToday = (): string => new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);

interface BarRow { key: string; label: string; value: number; tone?: string }

function Bars({ rows, empty }: { rows: BarRow[]; empty: string }) {
    const max = Math.max(1, ...rows.map((r) => r.value));
    if (rows.length === 0) return <p className="da-muted">{empty}</p>;
    return <>{rows.map((r) => (
        <div key={r.key} className="da-bar"><span>{r.label}</span><i className={r.tone ?? ''} style={{ ['--w' as string]: `${(r.value / max) * 100}%` }} /><b>{r.value}</b></div>
    ))}</>;
}

/** Running phases in flow order, leaving out the ones with nothing in them. */
export const phaseRows = (byPhase: CenterSummary['byPhase']): BarRow[] => PHASE_ORDER
    .map((phase) => ({ key: phase, label: PHASE_LABEL[phase], value: byPhase.filter((p) => p.phase === phase).reduce((s, p) => s + p.count, 0), tone: PHASE_TONE[phase] }))
    .filter((r) => r.value > 0);

interface Attention { key: string; label: string; count: number; to?: string }

/** What on this page waits for IT now, each with the tab where it is handled. */
function AttentionCard({ rows }: { rows: Attention[] }) {
    const open = rows.filter((r) => r.count > 0);
    return (
        <section className="da-card da-cpad" aria-label="Perlu perhatian">
            <b className="da-cs-h"><AlertTriangle aria-hidden="true" />Perlu perhatian</b>
            {open.length === 0 && <p className="da-muted">Tidak ada yang menunggu. Semua sudah ditangani.</p>}
            <ul className="da-attn">
                {open.map((r) => (
                    <li key={r.key}>
                        {r.to
                            ? <Link to={r.to} className="da-attn__row"><b>{r.count}</b><span>{r.label}</span><ChevronRight aria-hidden="true" /></Link>
                            : <span className="da-attn__row"><b>{r.count}</b><span>{r.label}</span></span>}
                    </li>
                ))}
            </ul>
        </section>
    );
}

function useAttention(age: NonNullable<CenterSummary['age']>): Attention[] {
    const { data: week } = useScheduleWeek(mondayOf(wibToday()));
    const { data: access } = useAccessView('soon');
    return [
        { key: 'unscheduled', label: 'barang sudah siap, belum dijadwalkan pasang', count: week?.unscheduled?.length ?? 0, to: '/devices-access/jadwal' },
        { key: 'expired', label: 'akses kedaluwarsa, belum dicabut', count: access?.counts.expired ?? 0, to: '/devices-access/akses?kelompok=expired' },
        { key: 'soon', label: 'akses berakhir dalam 7 hari', count: access?.counts.soon ?? 0, to: '/devices-access/akses' },
        { key: 'old', label: 'request berjalan lebih dari 7 hari', count: age.old },
    ];
}

/** "Ringkasan": where the hardware requests of this site stand, what needs IT now, what is asked most, how old. */
export function SummaryTab() {
    const navigate = useNavigate();
    const { data, isLoading, isError, refetch } = useCenterSummary();
    const age = data?.age ?? { fresh: 0, week: 0, old: 0 };
    const attention = useAttention(age);

    return (
        <div>
            {isError && <p role="alert" className="da-alert">Gagal memuat ringkasan. <button type="button" className="req-btn" onClick={() => void refetch()}>Coba lagi</button></p>}
            <div className="da-kpis" aria-busy={isLoading}>
                <Kpi icon={Laptop} tone="navy" label="Request hardware aktif" value={data?.activeHardware ?? 0} />
                <Kpi icon={Package} tone="amber" label="Dalam pembelian" value={data?.inProcurement ?? 0} />
                <Kpi icon={Wrench} tone="sky" label="Menunggu pemasangan" value={data?.waitingInstall ?? 0} onClick={() => navigate('/devices-access/jadwal')} />
                <Kpi icon={CheckCircle2} tone="green" label="Selesai bulan ini" value={data?.doneThisMonth ?? 0} />
            </div>
            <div className="da-sgrid">
                <AttentionCard rows={attention} />
                <section className="da-card da-cpad" aria-label="Posisi request saat ini">
                    <b className="da-cs-h">Posisi request saat ini</b>
                    <Bars empty="Belum ada request yang berjalan." rows={phaseRows(data?.byPhase ?? [])} />
                </section>
                <section className="da-card da-cpad" aria-label="Barang paling banyak diminta">
                    <b className="da-cs-h">Barang paling banyak diminta (30 hari)</b>
                    <Bars empty="Belum ada permintaan 30 hari terakhir." rows={(data?.topItems ?? []).map((i) => ({ key: i.name, label: i.name, value: i.count }))} />
                </section>
                <section className="da-card da-cpad" aria-label="Umur request belum selesai">
                    <b className="da-cs-h">Umur request belum selesai</b>
                    {age.fresh + age.week + age.old === 0 ? <p className="da-muted">Tidak ada request yang berjalan.</p> : <Bars empty="" rows={[
                        { key: 'fresh', label: 'Kurang dari 3 hari', value: age.fresh },
                        { key: 'week', label: '3 sampai 7 hari', value: age.week, tone: 'c-amber' },
                        { key: 'old', label: 'Lebih dari 7 hari', value: age.old, tone: 'hot' },
                    ]} />}
                </section>
            </div>
        </div>
    );
}
