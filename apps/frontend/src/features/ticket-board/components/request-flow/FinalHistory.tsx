import { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import type { FlowRevision } from './flowTypes';
import { whenText } from './formSources';

interface FinalHistoryProps {
    /** Newest first. */
    revisions: FlowRevision[];
    shown: number | null;
    onShow: (version: number | null) => void;
    onViewScan?: (version: number) => void;
}

/** The versions of a final document: which one is in use, which were replaced and why; the steps before it stay folded. */
export function FinalHistory({ revisions, shown, onShow, onViewScan }: FinalHistoryProps) {
    const [open, setOpen] = useState(false);
    const finals = revisions.filter((r) => r.kind === 'FIN');
    const before = revisions.filter((r) => r.kind !== 'FIN');
    const current = finals[0]?.version;
    const who = (r: FlowRevision) => [r.actorName, whenText(r.createdAt)].filter(Boolean).join(', ');
    return (
        <section className="req-card" aria-label="Riwayat">
            <h3>Riwayat</h3>
            <ol className="req-revs">
                {finals.map((r) => {
                    const inUse = r.version === current;
                    const on = (shown ?? current) === r.version;
                    return (
                        <li key={r.version} className={inUse ? 'is-cur' : ''}>
                            <span className="req-revs__v">v{r.version}</span>
                            <div>
                                <b>{inUse ? 'Final, dipakai' : 'Final, sudah diganti'}</b>
                                <small>{who(r)}</small>
                                {r.correctionReason && <small className="dp-why">Alasan: {r.correctionReason}</small>}
                            </div>
                            {finals.length > 1 && (inUse || r.hasPdf) && (
                                <button type="button" className="req-btn req-btn--sm" disabled={on} aria-label={on ? undefined : `Lihat v${r.version}`} onClick={() => onShow(inUse ? null : r.version)}>{on ? 'Ditampilkan' : 'Lihat'}</button>
                            )}
                        </li>
                    );
                })}
                {open && before.map((r) => (
                    <li key={r.version}>
                        <span className="req-revs__v">v{r.version}</span>
                        <div><b>{r.label.replace(' — ', ': ')}</b><small>{who(r)}</small></div>
                        {r.hasScan && onViewScan && <button type="button" className="req-revs__kind req-revs__scan" onClick={() => onViewScan(r.version)} aria-label={`Lihat form ber-TTD dokumen v${r.version}`}>Lihat scan</button>}
                    </li>
                ))}
            </ol>
            {before.length > 0 && (
                <button type="button" className="req-btn req-btn--sm req-btn--ghost dp-more" aria-expanded={open} onClick={() => setOpen(!open)}>
                    {open ? 'Tutup' : `${before.length} versi sebelum final`}<ChevronDown aria-hidden="true" className={open ? 'is-up' : ''} />
                </button>
            )}
        </section>
    );
}
