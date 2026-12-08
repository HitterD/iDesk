import { useState, type KeyboardEvent, type ReactNode } from 'react';
import { Check, Search, UserRoundPlus } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { UserAvatar } from '@/components/ui/UserAvatar';
import { cn } from '@/lib/utils';
import './person-filter.css';

export const UNASSIGNED_ID = 'unassigned';
export const MAX_PERSON_FILTER_SELECTIONS = 50;

export interface PersonOption {
    id: string;
    name: string;
    /** Departemen / role / site, shown under the name. */
    sub?: string;
    avatarUrl?: string | null;
}

interface PersonFilterPopoverProps {
    /** "Pemohon" or "PIC": names the dialog and the empty state. */
    label: string;
    selected: string[];
    onChange: (ids: string[]) => void;
    options: PersonOption[];
    /** The signed-in user, offered as the "Saya" shortcut. */
    me?: PersonOption | null;
    /** PIC only: adds the "Belum ada PIC" shortcut. */
    allowUnassigned?: boolean;
    /** Server-side search (Pemohon): called with the typed text; omit for instant client-side filtering. */
    onSearch?: (query: string) => void;
    isLoading?: boolean;
    searchPlaceholder: string;
    maxSelections?: number;
    /** The button that opens the popover (toolbar pop or column header filter). */
    children: ReactNode;
}

const matches = (option: PersonOption, query: string) =>
    !query || option.name.toLowerCase().includes(query) || (option.sub ?? '').toLowerCase().includes(query);

function Row({ option, checked, disabled, quick, onToggle }: { option: PersonOption; checked: boolean; disabled?: boolean; quick?: boolean; onToggle: () => void }) {
    const unassigned = option.id === UNASSIGNED_ID;
    return (
        <button type="button" role="checkbox" aria-checked={checked} disabled={disabled} className={cn('pf-row', checked && 'is-on', quick && 'is-quick')} onClick={onToggle}>
            <span className="pf-check" aria-hidden="true">{checked && <Check />}</span>
            {unassigned
                ? <span className="pf-av pf-av-dashed" aria-hidden="true"><UserRoundPlus /></span>
                : <UserAvatar user={{ id: option.id, fullName: option.name, avatarUrl: option.avatarUrl }} size="xs" />}
            <span className="pf-who"><b>{option.name}</b>{option.sub && <small>{option.sub}</small>}</span>
        </button>
    );
}

/** Multi-select people filter: search, "Saya" / "Belum ada PIC" shortcuts, checkbox list, footer actions. */
export function PersonFilterPopover({ label, selected, onChange, options, me, allowUnassigned, onSearch, isLoading, searchPlaceholder, maxSelections = MAX_PERSON_FILTER_SELECTIONS, children }: PersonFilterPopoverProps) {
    const [open, setOpen] = useState(false);
    const [query, setQuery] = useState('');
    const needle = query.trim().toLowerCase();
    const atLimit = selected.length >= maxSelections;

    const toggle = (id: string) => {
        if (selected.includes(id)) {
            onChange(selected.filter((v) => v !== id));
            return;
        }
        if (atLimit) return;
        onChange([...selected, id]);
    };
    const handleQuery = (value: string) => { setQuery(value); onSearch?.(value.trim()); };
    const handleOpenChange = (next: boolean) => {
        setOpen(next);
        if (!next) handleQuery('');
    };
    // Esc closes only this popover; the page behind (e.g. "Esc back to list") never sees it.
    const handleKeyDown = (event: KeyboardEvent) => {
        if (event.key === 'Escape') { event.stopPropagation(); setOpen(false); }
    };

    const unassignedOption: PersonOption = { id: UNASSIGNED_ID, name: 'Belum ada PIC', sub: 'Tiket belum ditetapkan' };
    const quick = [
        me && matches({ ...me, name: 'Saya', sub: me.name }, needle) ? { ...me, name: 'Saya', sub: me.name } : null,
        allowUnassigned && matches(unassignedOption, needle) ? unassignedOption : null,
    ].filter((option): option is PersonOption => option !== null);
    const isSearchPending = Boolean(onSearch && isLoading);
    // Server-search mode (Pemohon) displays server results directly without re-filtering by name/subtitle,
    // so matches on fields omitted from the subtitle (e.g. email) stay visible. While a search request
    // is pending, keep only already-selected options so stale results from an earlier query cannot be clicked.
    const rawList = onSearch
        ? options.filter((option) => option.id !== me?.id)
        : options.filter((option) => option.id !== me?.id && matches(option, needle));
    const list = isSearchPending
        ? rawList.filter((option) => selected.includes(option.id))
        : rawList;

    return (
        <Popover open={open} onOpenChange={handleOpenChange}>
            <PopoverTrigger asChild>{children}</PopoverTrigger>
            <PopoverContent align="start" collisionPadding={12} className="pf-pop" role="dialog" aria-label={`Filter ${label}`}
                onKeyDown={handleKeyDown} onEscapeKeyDown={(event) => event.stopPropagation()}>
                <label className="pf-search">
                    <Search aria-hidden="true" />
                    <input value={query} onChange={(event) => handleQuery(event.target.value)} placeholder={searchPlaceholder}
                        aria-label={`Cari ${label}`} autoComplete="off" autoFocus />
                </label>
                <div className="pf-list">
                    {quick.length > 0 && <div className="pf-group">Pintasan</div>}
                    {quick.map((option) => {
                        const checked = selected.includes(option.id);
                        return <Row key={option.id} option={option} quick checked={checked} disabled={!checked && atLimit} onToggle={() => toggle(option.id)} />;
                    })}
                    <div className="pf-group">{label === 'PIC' ? 'Staf ICT' : 'Pemohon'}</div>
                    {list.map((option) => {
                        const checked = selected.includes(option.id);
                        return <Row key={option.id} option={option} checked={checked} disabled={!checked && atLimit} onToggle={() => toggle(option.id)} />;
                    })}
                    {isSearchPending && <p className="pf-empty" role="status" aria-live="polite">Memuat…</p>}
                    {!isSearchPending && list.length === 0 && <p className="pf-empty">Tidak ada nama yang cocok.</p>}
                </div>
                {atLimit && (
                    <p className="pf-limit" role="status" aria-live="polite">
                        Maksimal {maxSelections} pilihan tercapai.
                    </p>
                )}
                <div className="pf-foot">
                    <span>{selected.length ? (atLimit ? `${selected.length}/${maxSelections} dipilih` : `${selected.length} dipilih`) : 'Belum ada pilihan'}</span>
                    <button type="button" className="pf-link" disabled={!selected.length} onClick={() => onChange([])}>Hapus pilihan</button>
                    <button type="button" className="idesk-btn is-primary sm" onClick={() => handleOpenChange(false)}>Selesai</button>
                </div>
            </PopoverContent>
        </Popover>
    );
}
