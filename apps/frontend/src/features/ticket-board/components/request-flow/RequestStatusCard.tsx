import { Check, Clock, FileText } from 'lucide-react';
import { isAdministrativeClosure, type RequestFlowView } from './flowTypes';

const dateLabel = new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Jakarta' });

export function RequestStatusCard({ view, onDocument }: { view: RequestFlowView; onDocument: () => void }) {
    const currentRole = view.phase === 'appr_mgr' ? 'MANAGER' : view.phase === 'appr_gm' ? 'GM' : null;
    const awaited = view.approvals?.find((row) => row.role === currentRole);
    return <section className="req-card req-statuscard" aria-label="Status permintaan Anda">
        <div className="req-statuscard__head"><div><h3>Status permintaan Anda</h3><b>{view.phaseLabel}</b>
            {awaited?.name && <p>Menunggu tanda tangan {awaited.name}</p>}
        </div><button type="button" className="req-btn" onClick={onDocument}><FileText aria-hidden="true" />Lihat dokumen v{view.documentVersion}</button></div>
        {Boolean(view.approvals?.length) && <ul className="req-appr">{view.approvals?.map((row) => <li key={row.role}>
            {row.signed ? <Check aria-hidden="true" /> : <Clock aria-hidden="true" />}
            <div><b>{row.name || row.label}</b><small>{row.name ? [row.label, row.jobTitle?.trim()].filter(Boolean).join(' · ') : ''}</small></div>
            <span>{row.signed ? `Sudah tanda tangan${row.signedAt ? ` · ${dateLabel.format(new Date(row.signedAt))}` : ''}` : 'Belum tanda tangan'}</span>
        </li>)}</ul>}
        {isAdministrativeClosure(view) && view.administrativeClosureReason && (
            <p className="req-warn"><b>Alasan penutupan:</b> {view.administrativeClosureReason}</p>
        )}
        {view.returnedReason && <p className="req-warn"><b>Dikembalikan ke IT:</b> {view.returnedReason}</p>}
    </section>;
}
