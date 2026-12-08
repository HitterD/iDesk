import { useState } from 'react';
import { ArrowUpDown, LayoutGrid, List, MessageSquareText, Search, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { NoteGridCard, NoteListRow } from './NoteCards';
import { filterNotes, groupNotes, type NoteLayout, type NoteOwnership, type NoteSort } from './noteListView';
import type { TicketNoteSummary } from './types';

const OWNERSHIP = [
    { value: 'all', label: 'Semua' }, { value: 'mine', label: 'Milik saya' }, { value: 'shared', label: 'Dibagikan ke saya' },
] as const;
const LAYOUTS = [
    { value: 'grid', label: <span className="sr-only">Grid</span>, icon: LayoutGrid, title: 'Grid', ariaLabel: 'Tampilan grid' },
    { value: 'list', label: <span className="sr-only">List</span>, icon: List, title: 'List', ariaLabel: 'Tampilan list' },
] as const;
const SORT_LABEL: Record<NoteSort, string> = { edited: 'Terbaru diedit', created: 'Terbaru dibuat' };
const LAYOUT_KEY = 'idesk.notes.layout';

function readLayout(): NoteLayout {
    try { return localStorage.getItem(LAYOUT_KEY) === 'list' ? 'list' : 'grid'; } catch { return 'grid'; }
}

interface Props {
    notes: TicketNoteSummary[]; userId: string; loading: boolean; failed: boolean;
    search?: string; onSearchChange?: (search: string) => void;
    onRetry: () => void; onOpen: (note: TicketNoteSummary) => void;
}

/** Notes overview (mockup 2 / 4b): search, ownership tabs, sort, Grid/List grouped by recency. */
export function NotesList({ notes, userId, loading, failed, search: controlledSearch, onSearchChange, onRetry, onOpen }: Props) {
    const [localSearch, setLocalSearch] = useState('');
    const search = controlledSearch ?? localSearch;
    const setSearch = onSearchChange ?? setLocalSearch;
    const [ownership, setOwnership] = useState<NoteOwnership>('all');
    const [sort, setSort] = useState<NoteSort>('edited');
    const [layout, setLayout] = useState<NoteLayout>(readLayout);
    const changeLayout = (next: NoteLayout) => { setLayout(next); try { localStorage.setItem(LAYOUT_KEY, next); } catch { /* per-viewer convenience only */ } };
    const visible = filterNotes(notes, userId, { search, ownership, sort });
    const groups = groupNotes(visible, sort);
    const filtered = Boolean(search.trim()) || ownership !== 'all';
    return <>
        <div className="nt-tools">
            <label className="queue-field max-w-[360px]">
                <Search aria-hidden="true" />
                <input type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder="Cari judul atau isi catatan..."
                    aria-label="Cari judul atau isi catatan" autoComplete="off" />
                {search && <button type="button" className="queue-field-clear" aria-label="Hapus pencarian" onClick={() => setSearch('')}><X /></button>}
            </label>
            <SegmentedControl options={OWNERSHIP} value={ownership} onValueChange={setOwnership} aria-label="Kepemilikan catatan" />
            <span className="flex-1" />
            <DropdownMenu>
                <DropdownMenuTrigger asChild><Button type="button" variant="outline" size="sm" className="h-8">
                    <ArrowUpDown className="mr-1.5 h-4 w-4" aria-hidden="true" />{SORT_LABEL[sort]}</Button></DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="z-[115] min-w-44">
                    <DropdownMenuRadioGroup value={sort} onValueChange={value => setSort(value as NoteSort)}>
                        {(Object.keys(SORT_LABEL) as NoteSort[]).map(key => <DropdownMenuRadioItem key={key} value={key}>{SORT_LABEL[key]}</DropdownMenuRadioItem>)}
                    </DropdownMenuRadioGroup>
                </DropdownMenuContent>
            </DropdownMenu>
            <SegmentedControl options={LAYOUTS} value={layout} onValueChange={changeLayout} aria-label="Tampilan" />
        </div>
        <div className="nt-body">
            {loading && <p role="status" className="py-6 text-center text-sm text-muted-foreground">Memuat catatan…</p>}
            {failed && <div role="alert" className="py-6 text-center text-sm"><p>Catatan tidak dapat dimuat.</p>
                <Button variant="outline" size="sm" className="mt-2" onClick={onRetry}>Coba lagi</Button></div>}
            {!loading && !failed && groups.length === 0 && <div className="nt-empty">
                <MessageSquareText aria-hidden="true" />
                <b>{filtered ? 'Tidak ada catatan yang cocok' : 'Belum ada catatan untuk Anda'}</b>
                <span>{filtered ? 'Coba kata lain atau ubah filter kepemilikan.' : 'Buat catatan untuk berdiskusi dengan rekan ICT tanpa terlihat oleh pemohon.'}</span>
            </div>}
            {groups.map(group => <section key={group.label} aria-label={group.label}>
                <h3 className="nt-group">{group.label}</h3>
                {layout === 'grid'
                    ? <div className="nt-grid">{group.notes.map(note => <NoteGridCard key={note.id} note={note} userId={userId} sort={sort} onOpen={onOpen} />)}</div>
                    : <div className="nt-list">{group.notes.map(note => <NoteListRow key={note.id} note={note} userId={userId} sort={sort} onOpen={onOpen} />)}</div>}
            </section>)}
        </div>
    </>;
}
