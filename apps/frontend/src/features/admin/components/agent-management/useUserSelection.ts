import { useCallback, useMemo, useState } from 'react';
import type { User } from '@/types/admin.types';

type Selection = ReadonlyMap<string, User>;

/** Swaps in the newest copy of every selected user that is on screen. */
const refreshed = (selection: Selection, visible: readonly User[]): Selection => {
    if (!visible.some((user) => selection.has(user.id))) return selection;
    const latest = new Map(visible.map((user) => [user.id, user]));
    return new Map([...selection].map(([id, user]) => [id, latest.get(id) ?? user]));
};

/**
 * Checked rows of the user list. Whole users are kept, not only ids, because a selection outlives the
 * page or search it was made on and every bulk dialog has to name the people it will change.
 * `visible` must keep its identity between renders until the list itself changes.
 */
export function useUserSelection(visible: readonly User[]) {
    const [selected, setSelected] = useState<Selection>(new Map());
    const [seen, setSeen] = useState(visible);
    if (seen !== visible) {
        setSeen(visible);
        setSelected((prev) => refreshed(prev, visible));
    }

    const users = useMemo(() => [...selected.values()], [selected]);
    const ids = useMemo(() => new Set(selected.keys()), [selected]);

    const keepOnly = useCallback((keep: readonly User[]) => {
        const keepIds = new Set(keep.map((user) => user.id));
        setSelected((prev) => new Map([...prev].filter(([id]) => keepIds.has(id))));
    }, []);
    const clear = useCallback(() => setSelected(new Map()), []);
    const remove = useCallback((id: string) => setSelected((prev) => new Map([...prev].filter(([key]) => key !== id))), []);

    const toggle = (id: string) => {
        if (selected.has(id)) return remove(id);
        const user = visible.find((u) => u.id === id);
        if (user) setSelected((prev) => new Map(prev).set(id, user));
    };

    /** Checks or unchecks the rows on screen; rows selected on another page or search stay selected. */
    const toggleVisible = () => {
        const visibleIds = new Set(visible.map((user) => user.id));
        const allSelected = visible.every((user) => selected.has(user.id));
        setSelected((prev) => (allSelected
            ? new Map([...prev].filter(([id]) => !visibleIds.has(id)))
            : new Map([...prev, ...visible.map((user) => [user.id, user] as const)])));
    };

    return { users, ids, toggle, toggleVisible, remove, clear, keepOnly };
}

export type UserSelection = ReturnType<typeof useUserSelection>;
