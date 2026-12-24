import { useState } from 'react';
import type { RequestKind } from '../requestKind';
import { FlowDialog } from './FlowDialog';
import { REASON_MIN } from './ApprovalDialog';

/** Same limit as the server (`CONFIRM_NOTE_MAX`). */
const NOTE_MAX = 1000;

interface IssueDialogProps {
    open: boolean;
    onClose: () => void;
    kind: RequestKind;
    onSubmit: (note: string) => Promise<unknown>;
}

interface IssueCopy { title: string; intro?: string; question: string; submit: string }

const COPY: Record<RequestKind, IssueCopy> = {
    HARDWARE: { title: 'Ada kendala', intro: 'Tiket kembali ke IT dan pemasangan diperiksa lagi.', question: 'Apa kendalanya?', submit: 'Kirim ke IT' },
    EFORM: { title: 'Akses belum berfungsi', question: 'Apa yang terjadi?', submit: 'Kirim ke ICT' },
};

/** The requester tells IT what is wrong; the ticket goes back to IT. */
export function IssueDialog({ open, onClose, kind, onSubmit }: IssueDialogProps) {
    const [note, setNote] = useState('');
    const copy = COPY[kind];
    const ready = note.trim().length >= REASON_MIN;
    return (
        <FlowDialog
            open={open} onClose={onClose} title={copy.title} intro={copy.intro}
            submitLabel={copy.submit} canSubmit={ready} missing={note && !ready ? `Minimal ${REASON_MIN} karakter` : null} onSubmit={() => onSubmit(note.trim())}
        >
            <label className="req-dialog__field">
                <span>{copy.question}</span>
                <textarea value={note} onChange={(event) => setNote(event.target.value)} maxLength={NOTE_MAX} aria-label={copy.question} />
            </label>
        </FlowDialog>
    );
}
