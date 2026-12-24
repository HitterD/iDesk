import { useMemo, type ReactNode } from 'react';
import { Check, FileCheck, FileX, Loader2 } from 'lucide-react';
import { SignedFormChatContext, signedFormInUse, useSignedFormChat, useSignedFormUpload, type ChatFile } from './signedForm';
import { usableUploads } from './formSources';
import { useRequestFlow } from './useRequestFlow';
import './signed-form-resolve.css';
import './signed-form-card.css';

/** Goes around the chat of a request ticket; only an E-Form (`ticketId` given) has a signed form. */
export function SignedFormChat({ ticketId, onOpenDocument, children }: { ticketId: string | null; onOpenDocument: () => void; children: ReactNode }) {
    const value = useMemo(() => (ticketId ? { ticketId, openDocument: onOpenDocument } : null), [ticketId, onOpenDocument]);
    return <SignedFormChatContext.Provider value={value}>{children}</SignedFormChatContext.Provider>;
}

interface Props { files: ChatFile[]; /** On the coloured bubble of the viewer's own message. */ onAccent: boolean }

/** Under a chat attachment of an E-Form ticket: one click makes it the signed form; the one in use is marked. */
export function UseAsSignedForm({ files, onAccent }: Props) {
    const chat = useSignedFormChat();
    return chat && files.length > 0 ? <Buttons ticketId={chat.ticketId} files={files} onAccent={onAccent} /> : null;
}

function Buttons({ ticketId, files, onAccent }: Props & { ticketId: string }) {
    const { data: view } = useRequestFlow(ticketId, true);
    const { sending, takeFromChat } = useSignedFormUpload(ticketId);
    if (!view?.eform) return null;
    const uploads = view.eform.signedUploads ?? [];
    const usable = new Set(usableUploads(uploads).map((u) => u.id));
    const current = signedFormInUse(view);
    const named = files.length > 1;
    const rows = files.map((file) => {
        const takenAs = uploads.filter((u) => u.status !== 'DISCARDED' && u.files.some((f) => f.chat?.path === file.path));
        if (takenAs.some((u) => u.id === current?.id)) {
            return <span key={file.path} className="sf-used"><Check aria-hidden="true" />{named ? `${file.name}: ` : ''}Form ber-TTD</span>;
        }
        // The answers changed or ICT asked for another one: this paper cannot come back.
        if (takenAs.length > 0 && !takenAs.some((u) => usable.has(u.id))) {
            return <span key={file.path} className="sf-used is-off"><FileX aria-hidden="true" />{named ? `${file.name}: ` : ''}Form lama, tidak berlaku</span>;
        }
        if (!view.eform?.canChangeSignedForm) return null;
        const busy = sending?.chatPath === file.path;
        return (
            <button key={file.path} type="button" className="sf-use" disabled={Boolean(sending)} onClick={() => takeFromChat(file)}
                aria-label={`Jadikan ${file.name} form ber-TTD`}>
                {busy ? <Loader2 className="sfr-spin" aria-hidden="true" /> : <FileCheck aria-hidden="true" />}
                <span>{named ? `Jadikan form ber-TTD: ${file.name}` : 'Jadikan form ber-TTD'}</span>
            </button>
        );
    }).filter(Boolean);
    return rows.length > 0 ? <div className={`sf-chat ${onAccent ? 'is-accent' : ''}`}>{rows}</div> : null;
}
