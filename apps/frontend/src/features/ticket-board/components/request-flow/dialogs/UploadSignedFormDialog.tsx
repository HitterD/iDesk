import { useState } from 'react';
import { Check, FileText, Image as ImageIcon } from 'lucide-react';
import { FlowDialog } from './FlowDialog';
import { EformSignedUploadBox } from '@/features/client/components/create-request/EformSignedUploadBox';
import type { ChatFormCandidate } from '../signedFormSources';
import '../signed-form-resolve.css';

interface UploadSignedFormDialogProps {
    open: boolean;
    onClose: () => void;
    formType?: string;
    isReupload?: boolean;
    onSubmit: (files: File[]) => Promise<unknown>;
    /** PDFs and pictures already sent in the ticket's chat (ICT on the requester's behalf): one can be used as is. */
    chatFiles?: ChatFormCandidate[];
    onSubmitChat?: (file: ChatFormCandidate) => Promise<unknown>;
}

const timeFmt = new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Jakarta' });

/** Requester (or ICT on their behalf) uploads 1-3 wet-signed E-Form files (PDF/JPG/PNG <= 10 MB), or ICT picks one from the chat. */
export function UploadSignedFormDialog({
    open,
    onClose,
    formType = 'VPN',
    isReupload = false,
    onSubmit,
    chatFiles = [],
    onSubmitChat,
}: UploadSignedFormDialogProps) {
    const [files, setFiles] = useState<File[]>([]);
    const [picked, setPicked] = useState<ChatFormCandidate | null>(null);
    const approverHint = formType === 'VPN' ? 'atasan dan GM' : 'atasan langsung dan atasan tidak langsung';
    const showChat = Boolean(onSubmitChat) && chatFiles.length > 0;

    return (
        <FlowDialog
            open={open}
            onClose={onClose}
            title={isReupload ? 'Upload ulang form ber-TTD' : 'Upload form ber-TTD'}
            intro={showChat ? 'Pilih form yang sudah dikirim di chat, atau unggah foto/scan baru. Versi lama tetap tersimpan.' : 'Foto atau scan form yang sudah ditandatangani. Versi lama tetap tersimpan.'}
            submitLabel="Kirim form ber-TTD"
            canSubmit={files.length > 0 || Boolean(picked)}
            onSubmit={() => (picked && onSubmitChat ? onSubmitChat(picked) : onSubmit(files))}
        >
            {showChat && (
                <div className="req-dialog__field">
                    <span>Dari chat tiket ini</span>
                    <div role="radiogroup" aria-label="Lampiran chat" className="sfr-files">
                        {chatFiles.map((c) => {
                            const on = picked?.path === c.path;
                            return (
                                <button key={c.path} type="button" role="radio" aria-checked={on} className={`sfr-file ${on ? 'is-on' : ''}`}
                                    onClick={() => { setPicked(on ? null : c); setFiles([]); }}>
                                    <span className={`sfr-file__ic sfr-file__ic--${c.kind}`}>{c.kind === 'pdf' ? <FileText aria-hidden="true" /> : <ImageIcon aria-hidden="true" />}</span>
                                    <span className="sfr-file__txt"><b title={c.name}>{c.name}</b><span>{c.senderName} · {timeFmt.format(new Date(c.createdAt))}</span></span>
                                    {c.fromRequester ? <em className="sfr-tag">Pemohon</em> : <span />}
                                    <span className="sfr-file__radio" aria-hidden="true">{on && <Check />}</span>
                                </button>
                            );
                        })}
                    </div>
                </div>
            )}
            <EformSignedUploadBox
                files={files}
                onChange={(next) => { setFiles(next); if (next.length) setPicked(null); }}
                showSkipNotice={false}
                hint="PDF, JPG atau PNG · maksimal 3 file, masing-masing 10 MB"
            />
            <p className="req-dialog__hint">
                Pastikan tanda tangan {approverHint} serta tanggalnya terbaca. ICT akan memeriksa lalu memberi akses.
            </p>
        </FlowDialog>
    );
}
