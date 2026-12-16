import React, { useMemo, useState } from 'react';
import { Clock3, Search, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { emojiCategories, emojiName, searchEmoji } from './emojiText';
import { readRecentEmoji, rememberEmoji } from './recentEmoji';

const RECENT_TAB = 'recent';

interface EmojiPickerProps {
    /** Called with the emoji the person picked; it is also saved as recently used. */
    onPick: (emoji: string) => void;
    /** Emoji shown as already chosen (the viewer's own reaction). */
    selected?: ReadonlySet<string>;
    title?: string;
    onClose?: () => void;
    className?: string;
}

/** Full emoji panel: Indonesian search, recent emoji and eight categories (mockup "Pilih emoji"). */
export const EmojiPicker: React.FC<EmojiPickerProps> = ({ onPick, selected, title = 'Pilih emoji', onClose, className }) => {
    const categories = useMemo(() => emojiCategories(), []);
    const [recent, setRecent] = useState(readRecentEmoji);
    const [tab, setTab] = useState(RECENT_TAB);
    const [query, setQuery] = useState('');
    const [hovered, setHovered] = useState('');
    const searching = query.trim().length > 0;
    const results = useMemo(() => (searching ? searchEmoji(query) : []), [query, searching]);
    const activeCategory = categories.find((category) => category.id === tab);
    const list = searching ? results : activeCategory?.list ?? recent;
    const sectionTitle = searching ? `Hasil untuk "${query.trim()}"` : activeCategory?.label ?? 'Terakhir dipakai';

    const pick = (emoji: string) => {
        setRecent(rememberEmoji(emoji));
        onPick(emoji);
    };

    return (
        <div className={cn('emoji-picker', className)} role="dialog" aria-label={title}>
            <div className="emoji-picker-search">
                <Search aria-hidden="true" />
                <input
                    type="search"
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    placeholder="Cari emoji, mis. terima kasih"
                    aria-label="Cari emoji"
                    autoComplete="off"
                />
                {onClose && (
                    <button type="button" className="chat-ctx-x h-7 w-7" aria-label="Tutup emoji" onClick={onClose}>
                        <X aria-hidden="true" />
                    </button>
                )}
            </div>

            {!searching && (
                <div className="emoji-picker-tabs" role="tablist" aria-label="Kategori emoji">
                    <button type="button" role="tab" aria-selected={tab === RECENT_TAB} aria-label="Terakhir dipakai" title="Terakhir dipakai"
                        className={cn(tab === RECENT_TAB && 'is-on')} onClick={() => setTab(RECENT_TAB)}>
                        <Clock3 aria-hidden="true" />
                    </button>
                    {categories.map((category) => (
                        <button key={category.id} type="button" role="tab" aria-selected={tab === category.id} aria-label={category.label}
                            title={category.label} className={cn(tab === category.id && 'is-on')} onClick={() => setTab(category.id)}>
                            {category.icon}
                        </button>
                    ))}
                </div>
            )}

            <p className="td-pop-title">{sectionTitle}</p>
            {list.length === 0 ? (
                <p className="emoji-picker-empty">Belum ada emoji yang cocok. Coba kata lain, mis. senang, oke, printer.</p>
            ) : (
                <div className="emoji-picker-grid">
                    {list.map((emoji) => (
                        <button
                            key={emoji}
                            type="button"
                            aria-label={emojiName(emoji)}
                            title={emojiName(emoji)}
                            aria-pressed={selected ? selected.has(emoji) : undefined}
                            className={cn(selected?.has(emoji) && 'is-on')}
                            onMouseEnter={() => setHovered(emoji)}
                            onFocus={() => setHovered(emoji)}
                            onClick={() => pick(emoji)}
                        >
                            {emoji}
                        </button>
                    ))}
                </div>
            )}

            <p className="emoji-picker-foot" aria-hidden="true">
                {hovered ? <><span className="emoji-picker-preview">{hovered}</span>{emojiName(hovered)}</> : 'Kirim satu emoji saja, nanti tampil sebagai stiker.'}
            </p>
        </div>
    );
};
