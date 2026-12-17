import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type RefObject } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '@/stores/useAuth';
import { enterTarget, flattenOptions, idleGroups, MIN_QUERY_LENGTH, optionHref, resultGroups, ticketListPath, type HeaderOption } from './headerSearchModel';
import { recordMenuUse } from './searchHistory';
import { useSearchMenuStore } from './searchMenuStore';
import { useHeaderSearch } from './useHeaderSearch';

/** Ctrl/⌘+K focuses the box from anywhere; Esc in the box closes it and is not passed to the page. */
export function useSearchHotkeys(inputRef: RefObject<HTMLInputElement | null>, open: () => void, close: () => void) {
    useEffect(() => {
        const onKeyDown = (e: KeyboardEvent) => {
            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
                const target = e.target as HTMLElement;
                const inOtherField = (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable) && target !== inputRef.current;
                if (inOtherField) return;
                e.preventDefault();
                inputRef.current?.focus();
                inputRef.current?.select();
                open();
            } else if (e.key === 'Escape' && document.activeElement === inputRef.current) {
                e.preventDefault();
                e.stopPropagation();
                close();
                inputRef.current?.blur();
            }
        };
        // Capture phase: a page's own Esc handler must never see an Esc this box took.
        window.addEventListener('keydown', onKeyDown, true);
        return () => window.removeEventListener('keydown', onKeyDown, true);
    }, [inputRef, open, close]);
}

function useCloseOnOutsideClick(slotRef: RefObject<HTMLElement | null>, close: () => void) {
    useEffect(() => {
        const onPointerDown = (event: MouseEvent) => {
            if (slotRef.current && !slotRef.current.contains(event.target as Node)) close();
        };
        document.addEventListener('mousedown', onPointerDown);
        return () => document.removeEventListener('mousedown', onPointerDown);
    }, [slotRef, close]);
}

/** What the panel shows for the current query: the idle lists before typing, results after. */
function useHeaderSearchGroups(query: string, isOpen: boolean) {
    const { user } = useAuth();
    const menu = useSearchMenuStore((state) => state.items);
    const { data, isLoading } = useHeaderSearch(query);
    const isTyping = query.trim().length >= MIN_QUERY_LENGTH;
    const groups = useMemo(
        () => (isTyping ? resultGroups(query, data, menu) : isOpen ? idleGroups(user?.id, menu) : []),
        [isTyping, query, data, menu, user?.id, isOpen],
    );
    const options = useMemo(() => flattenOptions(groups), [groups]);
    return { groups, options, isTyping, isLoading, userId: user?.id, listPath: ticketListPath(menu) };
}

/** State and keyboard handling of the header search box; HeaderSearch only renders it. */
export function useHeaderSearchBox(slotRef: RefObject<HTMLElement | null>, inputRef: RefObject<HTMLInputElement | null>) {
    const navigate = useNavigate();
    const [query, setQuery] = useState('');
    const [isOpen, setIsOpen] = useState(false);
    const [activeIndex, setActiveIndex] = useState(-1);
    const { groups, options, isTyping, isLoading, userId, listPath } = useHeaderSearchGroups(query, isOpen);
    const open = useCallback(() => setIsOpen(true), []);
    const close = useCallback(() => setIsOpen(false), []);

    useEffect(() => setActiveIndex(-1), [query]);
    useCloseOnOutsideClick(slotRef, close);
    useSearchHotkeys(inputRef, open, close);

    const pick = (option: HeaderOption) => {
        if (option.kind === 'menu') recordMenuUse(userId, option.entry.key);
        setIsOpen(false);
        setQuery('');
        inputRef.current?.blur();
        // The list pages read a fresh search from this marker (useTicketListUrlState).
        navigate(optionHref(option, listPath), { state: { headerSearch: Date.now() } });
    };

    const onKeyDown = (e: ReactKeyboardEvent<HTMLInputElement>) => {
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            if (!options.length) return;
            e.preventDefault();
            setIsOpen(true);
            const step = e.key === 'ArrowDown' ? 1 : -1;
            setActiveIndex((current) => (current + step + options.length) % options.length);
        } else if (e.key === 'Enter') {
            const target = activeIndex >= 0 ? options[activeIndex] : isTyping ? enterTarget(query, options) : null;
            if (!target) return;
            e.preventDefault();
            pick(target);
        }
    };

    const changeQuery = (value: string) => { setQuery(value); setIsOpen(true); };
    return { query, changeQuery, isOpen, open, activeIndex, setActiveIndex, groups, isTyping, isLoading, pick, onKeyDown };
}
