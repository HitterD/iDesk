import React, { useState } from 'react';
import { Check, Eye, Forward, Loader2, Search } from 'lucide-react';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { buildForwardContent, MAX_FORWARD_TARGETS } from './forwardMessage';
import { sendForward, targetLabel, useForwardMentionCandidates, useForwardTargets, type ForwardTarget } from './useForwardMessage';
import { ForwardMentionPicker } from './ForwardMentionPicker';
import type { MentionUser } from './MentionPicker';
import { MAX_MESSAGE_LENGTH } from './ChatComposer';

export interface ForwardSource {
    text: string;
    senderName: string;
    hasAttachments: boolean;
}

interface ForwardMessageDialogProps {
    source: ForwardSource | null;
    currentTicketId: string;
    /** "#TKT-2412": where the message is forwarded from. */
    sourceLabel: string;
    isStaff: boolean;
    onClose: () => void;
}

const summarize = (result: { sent: ForwardTarget[]; failed: ForwardTarget[] }) => {
    if (result.sent.length > 0) toast.success(`Pesan diteruskan ke ${result.sent.map(targetLabel).join(', ')}`);
    if (result.failed.length > 0) toast.error(`Gagal meneruskan ke ${result.failed.map(targetLabel).join(', ')}`);
};

/** Pick up to five tickets, add a note if you like, and the message is sent to each one. */
export const ForwardMessageDialog: React.FC<ForwardMessageDialogProps> = ({ source, currentTicketId, sourceLabel, isStaff, onClose }) => {
    const [query, setQuery] = useState('');
    const [note, setNote] = useState('');
    const [picked, setPicked] = useState<ForwardTarget[]>([]);
    const [mentioned, setMentioned] = useState<MentionUser[]>([]);
    const [isSending, setIsSending] = useState(false);
    const targets = useForwardTargets({ query, currentTicketId, isStaff, enabled: Boolean(source) });
    const candidates = useForwardMentionCandidates(picked);
    // Each ticket mentions only the picked people who belong to it.
    const payloadFor = (target: ForwardTarget) => {
        const allowed = candidates.allowedIn(target.id);
        const people = mentioned.filter((user) => allowed.has(user.id));
        const content = source ? buildForwardContent({
            text: source.text, sourceLabel, senderName: source.senderName, note, mentionNames: people.map((user) => user.fullName),
        }) : '';
        return { content, mentionedUserIds: people.map((user) => user.id) };
    };
    const longest = source
        ? buildForwardContent({ text: source.text, sourceLabel, senderName: source.senderName, note, mentionNames: mentioned.map((user) => user.fullName) })
        : '';
    const tooLong = longest.length > MAX_MESSAGE_LENGTH;
    const isPicked = (target: ForwardTarget) => picked.some((item) => item.id === target.id);

    const toggle = (target: ForwardTarget) => {
        if (isPicked(target)) setPicked((prev) => prev.filter((item) => item.id !== target.id));
        else if (picked.length < MAX_FORWARD_TARGETS) setPicked((prev) => [...prev, target]);
        else toast.info(`Maksimal ${MAX_FORWARD_TARGETS} tiket sekali kirim`);
    };

    const close = () => {
        setQuery('');
        setNote('');
        setPicked([]);
        setMentioned([]);
        onClose();
    };

    const submit = async () => {
        if (picked.length === 0 || tooLong || isSending) return;
        setIsSending(true);
        try {
            const result = await sendForward(picked, payloadFor);
            summarize(result);
            if (result.failed.length === 0) close();
            else setPicked(result.failed);
        } finally {
            setIsSending(false);
        }
    };

    return (
        <Dialog open={Boolean(source)} onOpenChange={(open) => { if (!open && !isSending) close(); }}>
            <DialogContent className="forward-dialog gap-0 p-0">
                <div className="forward-head">
                    <DialogTitle className="text-base font-bold">Teruskan pesan</DialogTitle>
                    <DialogDescription className="text-xs">Pilih hingga {MAX_FORWARD_TARGETS} tiket tujuan.</DialogDescription>
                </div>
                {source && <blockquote className="forward-preview">{source.text}</blockquote>}
                <label className="forward-search">
                    <Search aria-hidden="true" />
                    <input type="search" value={query} onChange={(e) => setQuery(e.target.value)}
                        placeholder="Cari nomor atau judul tiket" aria-label="Cari tiket tujuan" autoComplete="off" />
                </label>
                <ForwardTargetList targets={targets.data ?? []} isLoading={targets.isLoading} isError={targets.isError} isPicked={isPicked} onToggle={toggle} />
                {picked.length > 0 && (
                    <ForwardMentionPicker people={candidates.people} picked={mentioned} isLoading={candidates.isLoading} onChange={setMentioned} />
                )}
                <textarea className="forward-note" value={note} onChange={(e) => setNote(e.target.value)} rows={2}
                    placeholder="Tambahkan catatan (opsional)" aria-label="Catatan untuk tiket tujuan" />
                <p className="forward-hint"><Eye aria-hidden="true" />Pesan terlihat oleh pemohon dan tim tiket tujuan.
                    {source?.hasAttachments && ' Lampiran tidak ikut diteruskan.'}</p>
                {tooLong && <p className="forward-error" role="alert">Pesan terlalu panjang untuk diteruskan. Persingkat catatan atau kurangi orang yang disebut.</p>}
                <div className="forward-foot">
                    <button type="button" className="forward-cancel" onClick={close} disabled={isSending}>Batal</button>
                    <button type="button" className="forward-send" onClick={() => void submit()} disabled={picked.length === 0 || tooLong || isSending}>
                        {isSending ? <Loader2 className="idesk-spin" aria-hidden="true" /> : <Forward aria-hidden="true" />}
                        {picked.length > 0 ? `Teruskan ke ${picked.length} tiket` : 'Teruskan'}
                    </button>
                </div>
            </DialogContent>
        </Dialog>
    );
};

const ForwardTargetList: React.FC<{
    targets: ForwardTarget[];
    isLoading: boolean;
    isError: boolean;
    isPicked: (target: ForwardTarget) => boolean;
    onToggle: (target: ForwardTarget) => void;
}> = ({ targets, isLoading, isError, isPicked, onToggle }) => {
    if (isLoading) return <p className="forward-empty">Memuat tiket…</p>;
    if (isError) return <p className="forward-empty">Daftar tiket gagal dimuat. Coba cari lagi.</p>;
    if (targets.length === 0) return <p className="forward-empty">Tidak ada tiket yang cocok.</p>;
    return (
        <ul className="forward-list" aria-label="Tiket tujuan">
            {targets.map((target) => {
                const on = isPicked(target);
                return (
                    <li key={target.id}>
                        <button type="button" aria-pressed={on} className={cn('forward-item', on && 'is-on')} onClick={() => onToggle(target)}>
                            <span className="forward-check" aria-hidden="true">{on && <Check />}</span>
                            <span className="forward-item-t"><b>{targetLabel(target)}</b>{target.title}</span>
                        </button>
                    </li>
                );
            })}
        </ul>
    );
};
