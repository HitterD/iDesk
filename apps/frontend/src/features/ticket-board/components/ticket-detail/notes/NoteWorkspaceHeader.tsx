import { useState } from 'react';
import type { JSONContent } from '@tiptap/react';
import { ArrowLeft, Check, Ellipsis, History, LockKeyhole, Trash2 } from 'lucide-react';
import api from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { NOTE_TITLE_MAX_LENGTH } from './noteWorkspaceState';
import { formatNoteDate } from './noteListView';

interface Revision { id: string; document: JSONContent; closedAt: string }

interface Props {
    title: string; onTitleChange: (title: string) => void; readonly: boolean;
    members: React.ReactNode; dirty: boolean; saving: boolean;
    /** API base of a saved note; null while the note is a local draft. */
    base: string | null; canDelete: boolean;
    onBack: () => void; onSave: () => void; onDelete: () => void; onRestore: (document: JSONContent) => void;
}

/** Workspace header (mockup 3): back, inline title, member bar, version history, menu, save. */
export function NoteWorkspaceHeader({ title, onTitleChange, readonly, members, dirty, saving, base, canDelete, onBack, onSave, onDelete, onRestore }: Props) {
    return <header className="ws-head">
        <Button type="button" variant="ghost" size="sm" className="h-8 flex-none px-2" onClick={onBack}><ArrowLeft className="mr-1.5 h-4 w-4" aria-hidden="true" />Semua catatan</Button>
        <span className="ws-sep" aria-hidden="true" />
        <span className="nt-lock is-sm" aria-hidden="true"><LockKeyhole /></span>
        <input className="ws-title" value={title} maxLength={NOTE_TITLE_MAX_LENGTH} readOnly={readonly} placeholder="Catatan tanpa judul"
            aria-label="Judul catatan" onChange={event => onTitleChange(event.target.value)}
            onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); if (dirty) onSave(); } }} />
        {members}
        {base && <RevisionHistory base={base} disabled={readonly} onRestore={onRestore} />}
        {canDelete && <DropdownMenu>
            <DropdownMenuTrigger asChild><Button type="button" variant="outline" size="sm" className="h-8 w-8 flex-none p-0" aria-label="Menu lain"><Ellipsis className="h-4 w-4" /></Button></DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="z-[115] min-w-44">
                <DropdownMenuItem className="text-destructive focus:text-destructive" onSelect={onDelete}><Trash2 className="mr-2 h-4 w-4" aria-hidden="true" />Hapus catatan</DropdownMenuItem>
            </DropdownMenuContent>
        </DropdownMenu>}
        {!readonly && <Button type="button" size="sm" className="h-8 flex-none" disabled={!dirty || saving} onClick={onSave}>
            <Check className="mr-1.5 h-4 w-4" aria-hidden="true" />{saving ? 'Menyimpan…' : 'Simpan'}</Button>}
    </header>;
}

function RevisionHistory({ base, disabled, onRestore }: { base: string; disabled: boolean; onRestore: (document: JSONContent) => void }) {
    const [open, setOpen] = useState(false);
    const [revisions, setRevisions] = useState<Revision[] | null>(null);
    const [failed, setFailed] = useState(false);
    const load = (next: boolean) => {
        setOpen(next);
        if (!next) return;
        setFailed(false);
        void api.get<Revision[]>(`${base}/revisions`).then(response => setRevisions(response.data)).catch(() => setFailed(true));
    };
    return <Popover open={open} onOpenChange={load}>
        <PopoverTrigger asChild><Button type="button" variant="outline" size="sm" className="h-8 flex-none"><History className="mr-1.5 h-4 w-4" aria-hidden="true" />
            <span className="hidden lg:inline">Riwayat versi</span><span className="sr-only lg:hidden">Riwayat versi</span></Button></PopoverTrigger>
        <PopoverContent align="end" className="w-72 p-1.5">
            <p className="px-2 pb-1 pt-1.5 text-xs font-bold">Riwayat versi</p>
            {failed && <p role="alert" className="px-2 py-2 text-xs text-destructive">Riwayat tidak dapat dimuat.</p>}
            {!failed && !revisions && <p className="px-2 py-2 text-xs text-muted-foreground">Memuat…</p>}
            {revisions?.length === 0 && <p className="px-2 py-2 text-xs text-muted-foreground">Belum ada versi tersimpan sebelumnya.</p>}
            <ul className="max-h-64 overflow-y-auto">{revisions?.map(revision => <li key={revision.id}>
                <button type="button" disabled={disabled} className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-[12.5px] hover:bg-muted disabled:opacity-50"
                    onClick={() => { onRestore(revision.document); setOpen(false); }}>
                    <b className="font-semibold">{formatNoteDate(revision.closedAt)}</b><span className="text-[hsl(var(--idesk-sapphire))]">Pulihkan</span>
                </button></li>)}</ul>
        </PopoverContent>
    </Popover>;
}
