import { useState, type ClipboardEvent, type ChangeEvent, type Ref, type RefObject } from 'react';
import { FileArchive, FileSpreadsheet, File as FileIcon, Image as ImageIcon, Maximize2, Paperclip, Trash2, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { ATTACHMENT_ACCEPT, FILE_SIZE_LIMITS, MAX_ATTACHMENTS_PER_TICKET, formatFileSize } from '@/lib/file-validation';
import { CharCounter, FieldError, TicketFormRow, nudgeAttr } from './TicketFormSection';
import { DESCRIPTION_MAX, DESCRIPTION_MIN } from './createTicketValidation';
import { SheetTablePreview } from '@/features/ticket-board/components/ticket-detail/sheet/SheetTablePreview';
import { SheetPasteTip, useSheetPasteTip } from '@/features/ticket-board/components/ticket-detail/sheet/SheetPasteTip';
import { useSheetPaste } from '@/features/ticket-board/components/ticket-detail/sheet/useSheetPaste';
import { sheetToGfm, splitIntroAndTable } from '@/features/ticket-board/components/ticket-detail/sheet/gfmTable';
const MIN_TEXTAREA_HEIGHT = 120;

export interface PreviewItem { url: string; name: string; size: number; index: number }

function FileTypeIcon({ name }: { name: string }) {
    const ext = name.split('.').pop()?.toLowerCase() || '';
    if (['xls', 'xlsx', 'csv'].includes(ext)) return <FileSpreadsheet aria-hidden="true" className="text-emerald-600 dark:text-emerald-400" />;
    if (['zip', 'rar', '7z', 'tar', 'gz'].includes(ext)) return <FileArchive aria-hidden="true" className="text-amber-600 dark:text-amber-400" />;
    if (['png', 'jpg', 'jpeg', 'webp', 'gif'].includes(ext)) return <ImageIcon aria-hidden="true" className="text-blue-600 dark:text-blue-400" />;
    return <FileIcon aria-hidden="true" className="text-primary" />;
}

export interface DescriptionComposerProps {
    id: string;
    userId?: string;
    textareaRef: Ref<HTMLTextAreaElement>;
    fileInputRef: RefObject<HTMLInputElement | null>;
    /** Stored description: the typed text plus, after a blank line, a pasted table as GFM (+ format line). */
    value: string;
    error?: string;
    /** Rejected-submit counter; replays the field nudge while `error` is set. */
    attempt?: number;
    placeholder: string;
    files: File[];
    previews: Map<File, string>;
    onChange: (value: string) => void;
    /** Paste the composer did not claim as a table (screenshots and other files). */
    onPaste: (e: ClipboardEvent) => void;
    /** Attaches images: used by "Tempel sebagai gambar" after a table won over Excel's picture. */
    onPasteImages: (files: File[]) => void;
    onDropFiles: (files: File[]) => void;
    onFileInput: (e: ChangeEvent<HTMLInputElement>) => void;
    onRemoveFile: (index: number) => void;
    onPreview: (item: PreviewItem) => void;
}

/**
 * Details textarea with the attachment tray and toolbar; file rules stay with the caller.
 * An Excel / Sheets table pasted here shows as a sheet under the text and is kept in `value`
 * (same storage as chat), so the ticket detail renders it as a table.
 */
export function DescriptionComposer(props: DescriptionComposerProps) {
    const { id, textareaRef, fileInputRef, value, error, attempt = 0, placeholder, files, previews } = props;
    const [dragging, setDragging] = useState(false);
    const { text, table } = splitIntroAndTable(value);
    const update = (intro: string, grid: typeof table) => props.onChange(grid ? `${intro}\n\n${sheetToGfm(grid)}` : intro);
    const sheet = useSheetPaste({ table, onTableChange: next => update(text, next), onPasteImages: props.onPasteImages });
    const tip = useSheetPasteTip(props.userId);
    return (
        <TicketFormRow label="Detail masalah" htmlFor={id} required meta={<CharCounter value={text} min={table ? 0 : DESCRIPTION_MIN} max={DESCRIPTION_MAX} />}>
            <div
                className={cn('ct-ta', dragging && 'is-dragging', error && 'is-invalid')} data-nudge={nudgeAttr(error, attempt)}
                onDragOver={e => { e.preventDefault(); setDragging(true); }}
                onDragLeave={() => setDragging(false)}
                onDrop={e => { e.preventDefault(); setDragging(false); props.onDropFiles(Array.from(e.dataTransfer.files || [])); }}
            >
                <textarea id={id} ref={textareaRef} required={!table} maxLength={DESCRIPTION_MAX} value={text} placeholder={placeholder}
                    aria-invalid={Boolean(error)} aria-describedby={error ? `${id}-error` : undefined}
                    onPaste={e => {
                        // An Excel table wins over the picture Excel copies with it (the toast offers the picture).
                        if (sheet.onPaste(e)) return;
                        props.onPaste(e);
                    }}
                    onChange={e => {
                        update(e.target.value, table);
                        e.target.style.height = 'auto';
                        e.target.style.height = Math.max(MIN_TEXTAREA_HEIGHT, e.target.scrollHeight) + 'px';
                    }} />
                {table && <div className="ct-sheet"><SheetTablePreview table={table} onRemove={sheet.clear} /></div>}
                {tip.visible && <SheetPasteTip className="ct-sheet-tip" onDismiss={tip.dismiss} />}
                {files.length > 0 && <AttachmentTray files={files} previews={previews} onRemove={props.onRemoveFile} onPreview={props.onPreview} />}
                <div className="ct-tbar">
                    <input type="file" multiple ref={fileInputRef} className="hidden" onChange={props.onFileInput} accept={ATTACHMENT_ACCEPT} />
                    <button type="button" className="ct-chip ct-attach" onClick={() => fileInputRef.current?.click()} title="Lampirkan File / Screenshot">
                        <Paperclip aria-hidden="true" />Lampirkan
                        {files.length > 0 && <span className="ct-attach-count">{files.length}</span>}
                    </button>
                    <span className="ct-tbar-hint">Tempel gambar atau tabel Excel (Ctrl+V), atau seret file ke sini</span>
                    <span className="ct-spacer" />
                    <span className="ct-tbar-limit">
                        Maks. {MAX_ATTACHMENTS_PER_TICKET} file · {formatFileSize(FILE_SIZE_LIMITS.ATTACHMENT)}/file, video {formatFileSize(FILE_SIZE_LIMITS.VIDEO)}
                    </span>
                </div>
            </div>
            <FieldError id={`${id}-error`} message={error} />
        </TicketFormRow>
    );
}

function AttachmentTray({ files, previews, onRemove, onPreview }: {
    files: File[]; previews: Map<File, string>; onRemove: (index: number) => void; onPreview: (item: PreviewItem) => void;
}) {
    return (
        <div className="ct-tray">
            {files.map((file, index) => {
                const url = previews.get(file);
                const key = `${file.name}-${file.size}-${index}`;
                if (url) {
                    const open = () => onPreview({ url, name: file.name, size: file.size, index });
                    return (
                        <div key={key} className="ct-thumb group">
                            <img src={url} alt={file.name} onClick={open} />
                            <button type="button" onClick={open} className="ct-thumb-zoom" title="Lihat preview gambar" aria-label={`Lihat ${file.name}`}>
                                <Maximize2 aria-hidden="true" />
                            </button>
                            <button type="button" onClick={e => { e.stopPropagation(); onRemove(index); }} className="ct-thumb-remove" title="Hapus gambar" aria-label={`Hapus ${file.name}`}>
                                <X aria-hidden="true" />
                            </button>
                        </div>
                    );
                }
                return (
                    <div key={key} className="ct-file">
                        <FileTypeIcon name={file.name} />
                        <span className="truncate max-w-[150px]" title={file.name}>{file.name}</span>
                        <span className="ct-file-size">{formatFileSize(file.size)}</span>
                        <button type="button" onClick={() => onRemove(index)} className="ct-file-remove" title="Hapus file" aria-label={`Hapus ${file.name}`}>
                            <Trash2 aria-hidden="true" />
                        </button>
                    </div>
                );
            })}
        </div>
    );
}
