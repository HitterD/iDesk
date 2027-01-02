import { needsNoSignedForm, type RequestFlowView, type SignedUploadVersion } from './flowTypes';
import { collectChatFormCandidates, type ChatFormCandidate, type ChatFormSourceMessage } from './signedFormSources';

const when = new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
export const whenText = (iso: string): string => when.format(new Date(iso));
/** Backend `EDIT_LABEL`: a paper imported before such a version no longer matches the answers. */
const EDIT_LABEL = 'Isian diubah oleh';
const ENDS_USE: readonly SignedUploadVersion['status'][] = ['STALE', 'REVISION_REQUESTED'];

interface SourceBase { key: string; name: string; meta: string; image: boolean }
/** A form already on the ticket: the only kind a final document can be made from. */
export type StoredSource = SourceBase & ({ kind: 'upload'; uploadId: string; files: { id: string; mimeType: string }[] } | { kind: 'scan'; version: number } | { kind: 'system' });
/** Not a form at all: the final document is the filled system form. Only offered when nobody had to sign. */
export const SYSTEM_FORM: StoredSource = { kind: 'system', key: 'system', name: 'Form sistem', meta: 'Terisi lengkap, tanpa form ber-TTD', image: false };
export type FormSource = StoredSource | (SourceBase & { kind: 'chat'; candidate: ChatFormCandidate });

export const isStored = (source: FormSource | null | undefined): source is StoredSource => Boolean(source) && source!.kind !== 'chat';

/** The uploads that still count, newest first: from a voided or refused version on, it and everything older is out. */
export function usableUploads(uploads: SignedUploadVersion[] | undefined): SignedUploadVersion[] {
    const newestFirst = [...(uploads ?? [])].sort((a, b) => b.version - a.version);
    const end = newestFirst.findIndex((u) => ENDS_USE.includes(u.status));
    return (end < 0 ? newestFirst : newestFirst.slice(0, end)).filter((u) => u.status !== 'DISCARDED');
}

/** What the form is called everywhere: its first file, and how many there are. */
export const signedFormName = ({ files }: Pick<SignedUploadVersion, 'files'>): string =>
    `${files[0]?.fileName ?? 'Form ber-TTD'}${files.length > 1 ? ` (${files.length} file)` : ''}`;

/** Where the form came from: the chat (and who sent/attached it) or an upload. */
export const formOrigin = (
    upload: Pick<SignedUploadVersion, 'files' | 'uploadedByName'> & Partial<Pick<SignedUploadVersion, 'uploadedById'>>,
    requesterId?: string,
): string => {
    const chatSender = upload.files[0]?.chat?.senderName;
    if (chatSender) {
        return upload.uploadedByName && upload.uploadedByName !== chatSender
            ? `Chat ${chatSender} · diunggah ${upload.uploadedByName}`
            : `Chat ${chatSender}`;
    }
    const fallback = requesterId && upload.uploadedById && upload.uploadedById !== requesterId ? 'ICT' : 'pemohon';
    return `Upload ${upload.uploadedByName || fallback}`;
};

export function uploadSource(
    upload: Pick<SignedUploadVersion, 'id' | 'createdAt' | 'files' | 'uploadedByName' | 'uploadedById'>,
    uploaderName: string,
    requesterId?: string,
): StoredSource {
    const [first] = upload.files;
    return {
        kind: 'upload', key: upload.id, uploadId: upload.id, name: signedFormName(upload), image: Boolean(first?.mimeType.startsWith('image/')),
        meta: `${formOrigin({ ...upload, uploadedByName: uploaderName }, requesterId)}, ${whenText(upload.createdAt)}`, files: upload.files.map((f) => ({ id: f.id, mimeType: f.mimeType })),
    };
}

/** Forms ICT can make the final document from right away, newest first. */
export function storedSources(view: Pick<RequestFlowView, 'eform' | 'revisions'>, requesterId?: string): StoredSource[] {
    const uploads = usableUploads(view.eform?.signedUploads);
    const forms = uploads.map((u) => uploadSource(u, u.uploadedByName ?? '', requesterId));
    const newestFirst = [...view.revisions].sort((a, b) => b.version - a.version);
    const lastEdit = newestFirst.find((r) => r.label.startsWith(EDIT_LABEL))?.version ?? 0;
    const scan = newestFirst.find((r) => r.hasScan && r.version > lastEdit);
    if (!scan) return forms;
    const imported: StoredSource = { kind: 'scan', key: `scan-${scan.version}`, version: scan.version, name: `Scan dokumen v${scan.version}`, image: false, meta: `Impor ${scan.actorName || 'ICT'}, ${whenText(scan.createdAt)}` };
    const place = uploads.findIndex((u) => new Date(u.createdAt) < new Date(scan.createdAt));
    return place < 0 ? [...forms, imported] : [...forms.slice(0, place), imported, ...forms.slice(place)];
}

/** Everything ICT can pick: the stored forms (or the system form when nobody had to sign), then the chat's files that were not brought in yet, the requester's first. */
export function formSources(view: Pick<RequestFlowView, 'eform' | 'revisions'>, messages: ChatFormSourceMessage[] | undefined, requesterId?: string): FormSource[] {
    // A file ICT took back can be picked again.
    const files = (view.eform?.signedUploads ?? []).filter((u) => u.status !== 'DISCARDED').flatMap((u) => u.files);
    const taken = new Set(files.map((f) => f.chat?.path));
    // Versions from before the chat path was kept are recognised by name and size.
    const broughtIn = new Set(files.filter((f) => !f.chat).map((f) => `${f.fileName}|${f.sizeBytes}`));
    const chat = collectChatFormCandidates(messages, requesterId)
        .filter((c) => !taken.has(c.path) && !broughtIn.has(`${c.name}|${c.size}`))
        .sort((a, b) => Number(b.fromRequester) - Number(a.fromRequester))
        .map((candidate): FormSource => ({
            kind: 'chat', key: candidate.path, candidate, name: candidate.name, image: candidate.kind === 'image',
            meta: `Chat ${candidate.senderName}, ${whenText(candidate.createdAt)}`,
        }));
    return [...storedSources(view, requesterId), ...(needsNoSignedForm(view) ? [SYSTEM_FORM] : []), ...chat];
}

/** What the QR on the paper says about whose form it is; null when there is nothing to warn about. */
export function paperWarning(qr: string | null, ticketNumber: string, formType: string): string | null {
    if (!qr) return 'QR tidak terbaca. Pastikan ini form untuk tiket ini.';
    const owner = qr.trim().replace(/\/v\d+$/, '');
    // Printed before the request was sent: it names only the kind of form.
    if (owner === `DRAFT-${formType}`) return null;
    // Opened from a list the ticket number may be unknown; a draft of another kind is wrong either way.
    if (!ticketNumber && !owner.startsWith('DRAFT-')) return null;
    return owner === ticketNumber ? null : 'QR di form ini milik dokumen lain. Pastikan formnya benar.';
}
