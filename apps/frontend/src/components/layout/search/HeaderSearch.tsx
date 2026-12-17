import { useId, useRef } from 'react';
import { Search, X } from 'lucide-react';
import { ChristmasOrnaments } from '@/features/seasonal/ChristmasDecor';
import { HeaderSearchResults, optionId } from './HeaderSearchResults';
import { useHeaderSearchBox } from './useHeaderSearchBox';
import './headerSearch.css';

const LABEL = 'Cari tiket, artikel, atau menu';
const isMacPlatform = () => typeof navigator !== 'undefined' && /Mac|iPod|iPhone|iPad/.test(navigator.platform);

function ShortcutOrClear({ query, onClear }: { query: string; onClear: () => void }) {
    if (query) {
        return (
            <button type="button" onClick={onClear}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-[hsl(var(--idesk-chrome-muted))] hover:text-white p-1.5 rounded-md hover:bg-white/10 transition-colors"
                aria-label="Hapus pencarian">
                <X className="w-4 h-4" />
            </button>
        );
    }
    return (
        <div className="absolute right-3.5 top-1/2 -translate-y-1/2 flex items-center pointer-events-none select-none">
            <kbd className="idesk-topbar-kbd px-2 py-0.5 text-xs font-mono font-medium rounded-md">{isMacPlatform() ? '⌘K' : 'Ctrl+K'}</kbd>
        </div>
    );
}

/** The one search of the staff header: tickets, menu pages, articles and people (see headerSearchModel). */
export function HeaderSearch() {
    const slotRef = useRef<HTMLDivElement>(null);
    const inputRef = useRef<HTMLInputElement>(null);
    const listId = useId();
    const box = useHeaderSearchBox(slotRef, inputRef);

    return (
        <div className="idesk-topbar-search-slot" ref={slotRef} data-testid="topbar-search-slot">
            <ChristmasOrnaments set="agent" />
            <div className="relative group">
                <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-[hsl(var(--idesk-chrome-muted))] group-focus-within:text-white transition-colors z-10" aria-hidden="true" />
                <input
                    ref={inputRef} type="text" role="combobox"
                    aria-expanded={box.isOpen} aria-controls={listId} aria-haspopup="listbox" aria-autocomplete="list"
                    aria-activedescendant={box.activeIndex >= 0 ? optionId(listId, box.activeIndex) : undefined}
                    value={box.query} onChange={(e) => box.changeQuery(e.target.value)} onFocus={box.open} onKeyDown={box.onKeyDown}
                    placeholder={LABEL} aria-label={LABEL} autoComplete="off" spellCheck={false}
                    className="idesk-topbar-search w-full h-10 pl-10 pr-20 rounded-xl text-sm transition-[box-shadow,border-color,background-color] duration-200 ease-out font-sans"
                />
                <ShortcutOrClear query={box.query} onClear={() => { box.changeQuery(''); inputRef.current?.focus(); }} />
                {box.isOpen ? (
                    <HeaderSearchResults id={listId} groups={box.groups} query={box.query} activeIndex={box.activeIndex} isTyping={box.isTyping}
                        isLoading={box.isLoading} onPick={box.pick} onHover={box.setActiveIndex} />
                ) : null}
            </div>
        </div>
    );
}
