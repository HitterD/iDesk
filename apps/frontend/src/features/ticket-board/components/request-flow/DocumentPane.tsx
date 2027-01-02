import { ArrowLeft, ChevronRight, Download, FileCheck, FileText, FileWarning, Printer, RotateCw, Upload } from 'lucide-react';
import { PdfCanvasViewer } from '@/lib/pdf/PdfCanvasViewer';
import type { ReactNode } from 'react';
import type { FlowRevision } from './flowTypes';
import { FinalHistory } from './FinalHistory';

const when = new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

const KIND_LABEL: Record<FlowRevision['kind'], string> = { GEN: 'Dibuat', DIG: 'TTD digital', IMP: 'Impor kertas', FIN: 'Final' };

const latestOf = (revisions: FlowRevision[]): FlowRevision | undefined =>
    revisions.reduce<FlowRevision | undefined>((top, r) => (!top || r.version > top.version ? r : top), undefined);

interface DocumentPaneProps {
    revisions: FlowRevision[];
    /** The latest version's PDF bytes, once loaded; null while loading or when it failed. */
    previewData: ArrayBuffer | null;
    previewError?: boolean;
    onDownload: (version: number) => void;
    onPrint?: () => void;
    onImport?: () => void;
    /** Opens the signed form an imported version came from. */
    onViewScan?: (version: number) => void;
    /** E-Form: its signed form or final document, shown above the document's own actions. */
    form?: ReactNode;
    /** E-Form: ICT's note card shown under the final document and above the history. */
    note?: ReactNode;
    /** False when `form` already offers the download (the final document). */
    showActions?: boolean;
    /** Heading of those actions next to `form`. */
    actionsTitle?: string;
    /** Once the document is final: which final version is on the left (null = the one in use), and how to change it. */
    finals?: { shown: number | null; onShow: (version: number | null) => void };
    onRetry?: () => void;
}

/** The "Dokumen" tab (mockup renderDocPane): the PDF itself on the left, the actions and the version history on the right. */
export function DocumentPane({ revisions, previewData, previewError = false, onDownload, onPrint, onImport, onViewScan, form, note, showActions = true, actionsTitle = 'Dokumen', finals, onRetry }: DocumentPaneProps) {
    const ordered = [...revisions].sort((a, b) => b.version - a.version);
    const latest = ordered[0]?.version;
    return (
        <div className="req-docpane">
            <section className="req-card req-docpane__paper" aria-label="Pratinjau dokumen">
                {finals && finals.shown !== null && (
                    <div className="dp-old" role="status">
                        <FileWarning aria-hidden="true" /><span>v{finals.shown} sudah diganti v{latest}</span>
                        <button type="button" className="req-btn req-btn--sm" onClick={() => finals.onShow(null)}><ArrowLeft aria-hidden="true" />Kembali ke v{latest}</button>
                    </div>
                )}
                {latest === undefined ? <p className="req-muted">Belum ada dokumen.</p>
                    : previewError ? (
                        <div className="ga-msg" role="alert">
                            <p>Pratinjau gagal dimuat.</p>
                            {onRetry && <button type="button" className="req-btn req-btn--sm" onClick={onRetry}><RotateCw aria-hidden="true" />Coba lagi</button>}
                        </div>
                    )
                        : previewData ? <div className="req-docpane__frame"><PdfCanvasViewer data={previewData} label={`Pratinjau dokumen v${finals?.shown ?? latest}`} /></div>
                            : <p aria-busy="true" className="req-muted">Memuat pratinjau…</p>}
            </section>
            <div className="req-docpane__side">
                {form}
                {showActions && <section className="req-card" aria-label="Dokumen">
                    <h3><FileCheck aria-hidden="true" />{form ? actionsTitle : 'Satu dokumen, satu sumber'}</h3>
                    {!form && <p className="req-muted">Setiap tanda tangan, digital maupun kertas, masuk ke dokumen yang sama. Form ber-TTD bisa diambil dari chat atau hasil scan; QR yang tidak cocok dengan versi terakhir tidak menghalangi, dan catatannya tidak wajib.</p>}
                    {latest !== undefined && (
                        <div className="req-btnrow">
                            <button type="button" className="req-btn req-btn--sm" onClick={() => onDownload(latest)}><Download aria-hidden="true" />Unduh v{latest}</button>
                            {onPrint && <button type="button" className="req-btn req-btn--sm" onClick={onPrint} disabled={!previewData}><Printer aria-hidden="true" />Cetak</button>}
                            {onImport && <button type="button" className="req-btn req-btn--sm req-btn--navy" onClick={onImport}><Upload aria-hidden="true" />Selesaikan dengan form ber-TTD</button>}
                        </div>
                    )}
                </section>}
                {note}
                {finals ? <FinalHistory revisions={ordered} shown={finals.shown} onShow={finals.onShow} onViewScan={onViewScan} /> : <section className="req-card" aria-label="Riwayat versi">
                    <h3>Riwayat versi</h3>
                    <ol className="req-revs">
                        {ordered.map((revision) => (
                            <li key={revision.version} className={revision.version === latest ? 'is-cur' : ''}>
                                <span className="req-revs__v">v{revision.version}</span>
                                <div>
                                    <b data-testid="revision-label">{revision.label}</b>
                                    <small>{revision.actorName ? `${revision.actorName} · ` : ''}{when.format(new Date(revision.createdAt))}</small>
                                </div>
                                {revision.hasScan && onViewScan
                                    ? <button type="button" className="req-revs__kind req-revs__scan" onClick={() => onViewScan(revision.version)} aria-label={`Lihat form ber-TTD dokumen v${revision.version}`}>Lihat scan</button>
                                    : <span className="req-revs__kind">{KIND_LABEL[revision.kind] ?? revision.kind}</span>}
                            </li>
                        ))}
                    </ol>
                </section>}
            </div>
        </div>
    );
}

interface DocumentMiniProps {
    revisions: FlowRevision[];
    onOpen: () => void;
}

/** The inspector's document card (mockup `docmini`): one row with the version and its last change, opening the Dokumen tab. */
export function DocumentMini({ revisions, onOpen }: DocumentMiniProps) {
    const latest = latestOf(revisions);
    if (!latest) return null;
    return (
        <section className="req-card" aria-label="Dokumen ringkas" data-inspector-section="doc">
            <h3><FileCheck aria-hidden="true" />Dokumen</h3>
            <button type="button" className="req-docmini" onClick={onOpen} aria-label={`Dokumen v${latest.version}: ${latest.label}`}>
                <span className="req-docmini__fi"><FileText aria-hidden="true" /><em>v{latest.version}</em></span>
                <span className="req-docmini__txt"><b>Dokumen v{latest.version}</b><span>{latest.label}</span></span>
                <ChevronRight aria-hidden="true" />
            </button>
        </section>
    );
}
