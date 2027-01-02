import { BarChart3, X } from 'lucide-react';

/** The comparison dialog shows two agents side by side. */
const COMPARE_COUNT = 2;

/** Appears once an agent is checked on the Kinerja Agent tab; checking there only ever compares. */
export function AgentCompareBar({ count, onCompare, onClear }: { count: number; onCompare: () => void; onClear: () => void }) {
    if (count === 0) return null;
    const ready = count === COMPARE_COUNT;
    return (
        <section className="mg-u-bulk" aria-label="Bandingkan agent">
            <strong role="status">{count} agent dipilih</strong>
            {!ready && <span className="mg-u-bulk-hint">Pilih {COMPARE_COUNT} agent untuk dibandingkan</span>}
            <span className="mg-u-bulk-space" />
            <button type="button" className="mg-u-bulk-btn" onClick={onCompare} disabled={!ready}><BarChart3 aria-hidden="true" />Bandingkan</button>
            <button type="button" className="mg-u-bulk-btn is-icon" onClick={onClear} aria-label="Batal pilih" title="Batal pilih"><X aria-hidden="true" /></button>
        </section>
    );
}
