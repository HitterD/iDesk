import React, { useEffect, useState } from 'react';
import { ChevronDown, Download, Eye, FileImage, FileText, History, RefreshCw, Upload } from 'lucide-react';
import { cn } from '@/lib/utils';
import { TicketPill } from '@/components/ui/ticket-pill';
import type { SignedUploadFileMeta, SignedUploadVersion } from '../request-flow/flowTypes';
import { fmtShort, fmtSize, originalOf, versionState } from './eformCardState';
import { fetchSignedFile, isImageFile } from './signedFormFiles';

type Download = (uploadId: string, file: SignedUploadFileMeta) => void;

/** A picture of a signed photo, fetched with the auth header; quiet skeleton while it loads, a line when it fails. */
function ImageThumb({ ticketId, uploadId, file, onView }: { ticketId: string; uploadId: string; file: SignedUploadFileMeta; onView: () => void }) {
    const [state, setState] = useState<{ url: string | null; failed: boolean }>({ url: null, failed: false });
    useEffect(() => {
        let active = true;
        let objectUrl: string | null = null;
        fetchSignedFile(ticketId, uploadId, file.id)
            .then((res) => {
                if (!active) return;
                objectUrl = URL.createObjectURL(res.data as Blob);
                setState({ url: objectUrl, failed: false });
            })
            .catch(() => { if (active) setState({ url: null, failed: true }); });
        return () => {
            active = false;
            if (objectUrl) URL.revokeObjectURL(objectUrl);
        };
    }, [ticketId, uploadId, file.id]);

    if (state.failed) return <p className="tef-thumb tef-thumb--msg">Pratinjau foto gagal dimuat. Buka lewat Lihat.</p>;
    if (!state.url) return <div className="tef-thumb tef-thumb--loading" aria-label="Memuat pratinjau" role="status" />;
    return (
        <button type="button" className="tef-thumb" onClick={onView} aria-label={`Lihat ${file.fileName} lebih besar`}>
            <img src={state.url} alt={file.fileName} />
        </button>
    );
}

interface FileRowProps { ticketId: string; uploadId: string; file: SignedUploadFileMeta; onView: () => void; onDownload: Download }

/** One file of the latest version: name on one line, size under it, Lihat and Unduh at the end. */
function FileRow({ ticketId, uploadId, file, onView, onDownload }: FileRowProps) {
    const image = isImageFile(file);
    const Icon = image ? FileImage : FileText;
    const original = originalOf(file);
    return (
        <li className="tef-file">
            <div className="tef-file__row">
                <span className="tef-file__ico"><Icon aria-hidden="true" /></span>
                <span className="tef-file__t">
                    <b title={file.fileName}>{file.fileName}</b>
                    <small>{image ? 'Foto' : 'PDF'} · {fmtSize(file.sizeBytes)}</small>
                </span>
                <span className="tef-file__acts">
                    <button type="button" className="req-btn req-btn--sm" aria-label={`Lihat ${file.fileName}`} onClick={onView}>
                        <Eye aria-hidden="true" /> Lihat
                    </button>
                    <button type="button" className="req-btn req-btn--sm req-btn--ghost tef-icon-btn" aria-label={`Unduh ${file.fileName}`} title="Unduh" onClick={() => onDownload(uploadId, file)}>
                        <Download aria-hidden="true" />
                    </button>
                </span>
            </div>
            {file.numberUpdate && (
                <p className="tef-renum">
                    <RefreshCw aria-hidden="true" />
                    <span>Nomor diperbarui otomatis dari <b>{file.numberUpdate.from}</b>.</span>
                    {original && (
                        <button type="button" className="tef-linkbtn" onClick={() => onDownload(uploadId, original)}>Unduh file asli</button>
                    )}
                </p>
            )}
            {image && <ImageThumb ticketId={ticketId} uploadId={uploadId} file={file} onView={onView} />}
        </li>
    );
}

interface LatestProps {
    ticketId: string;
    upload: SignedUploadVersion;
    onView: (uploadId: string, fileId?: string) => void;
    onDownload: Download;
}

/** The version ICT checks now: its state, when it came, and its files. */
export function LatestSignedVersion({ ticketId, upload, onView, onDownload }: LatestProps) {
    const state = versionState(upload, true);
    return (
        <section className="tef-ver" aria-label={`Form ber-TTD v${upload.version}`}>
            <header className="tef-ver__head">
                <span className="tef-ver__v">v{upload.version}</span>
                <TicketPill tone={state.tone} className="tef-pill">{state.label}</TicketPill>
                <span className="tef-ver__when">
                    {upload.uploadedByName ? `${upload.uploadedByName} · ` : ''}{fmtShort(upload.createdAt)}
                </span>
            </header>
            {upload.files.length === 0 ? (
                <p className="tef-muted">Versi ini tidak berisi file.</p>
            ) : (
                <ul className="tef-files">
                    {upload.files.map((f) => (
                        <FileRow key={f.id} ticketId={ticketId} uploadId={upload.id} file={f} onView={() => onView(upload.id, f.id)} onDownload={onDownload} />
                    ))}
                </ul>
            )}
        </section>
    );
}

interface HistoryProps { versions: SignedUploadVersion[]; onView: (uploadId: string) => void; onDownload: Download }

/** Earlier versions, folded away: they are the record, not the thing to check. */
export function VersionHistory({ versions, onView, onDownload }: HistoryProps) {
    const [open, setOpen] = useState(false);
    if (versions.length === 0) return null;
    return (
        <div className="tef-hist">
            <button type="button" className="tef-hist__toggle" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
                <History aria-hidden="true" />
                Riwayat versi · {versions.length} sebelumnya
                <ChevronDown aria-hidden="true" className={cn('tef-hist__chev', open && 'is-open')} />
            </button>
            {open && (
                <ul className="tef-hist__list" aria-label="Riwayat versi form ber-TTD">
                    {versions.map((up) => {
                        const state = versionState(up, false);
                        const first = up.files[0];
                        return (
                            <li key={up.id} className="tef-hist__row">
                                <span className="tef-ver__v">v{up.version}</span>
                                <span className="tef-hist__t">
                                    <span className="tef-hist__top">
                                        <TicketPill tone={state.tone} className="tef-pill">{state.label}</TicketPill>
                                        <small>{fmtShort(up.createdAt)}</small>
                                    </span>
                                    {first && <small className="tef-hist__name">{up.files.map((f) => f.fileName).join(', ')}</small>}
                                    {up.revisionReason && <small className="tef-hist__why">Alasan: {up.revisionReason}</small>}
                                </span>
                                <span className="tef-file__acts">
                                    <button type="button" className="req-btn req-btn--sm req-btn--ghost tef-icon-btn" aria-label={`Lihat v${up.version}`} title="Lihat" disabled={!first} onClick={() => onView(up.id)}>
                                        <Eye aria-hidden="true" />
                                    </button>
                                    <button type="button" className="req-btn req-btn--sm req-btn--ghost tef-icon-btn" aria-label={`Unduh v${up.version}`} title="Unduh" disabled={!first} onClick={() => first && onDownload(up.id, first)}>
                                        <Download aria-hidden="true" />
                                    </button>
                                </span>
                            </li>
                        );
                    })}
                </ul>
            )}
        </div>
    );
}

/** Nothing uploaded yet: say who does what next, in the words of the bar above. */
export function NoSignedForm({ isRequester, actionsAbove }: { isRequester: boolean; actionsAbove: boolean }) {
    return (
        <div className="tef-empty">
            <span className="tef-file__ico"><Upload aria-hidden="true" /></span>
            <p>
                <b>Belum ada form ber-TTD</b>
                <span>
                    {isRequester
                        ? `Unduh form, tanda tangani, lalu unggah hasilnya${actionsAbove ? ' lewat tombol di bilah atas' : ''}.`
                        : 'Pemohon menandatangani form (digital atau kertas), lalu mengunggahnya di sini.'}
                </span>
            </p>
        </div>
    );
}
