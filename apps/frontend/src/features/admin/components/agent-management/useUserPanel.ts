import { useCallback, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import api from '@/lib/api';
import type { User } from '@/types/admin.types';

/** Enough to hold every account that shares the searched email text. */
const LOOKUP_LIMIT = '20';

interface OpenedUser {
    user: User;
    isEditing: boolean;
}

/** The account as the server has it now. There is no endpoint for one account, so it is searched by email. */
async function fetchAccount({ id, email }: User): Promise<User | null> {
    const params = new URLSearchParams({ search: email, status: 'all', limit: LOOKUP_LIMIT });
    const { data } = await api.get<{ data: User[] }>(`/users?${params}`);
    return data.data.find((user) => user.id === id) ?? null;
}

/** Which account is open beside the list, and whether its profile is being edited. */
export function useUserPanel(listed: readonly User[]) {
    const [opened, setOpened] = useState<OpenedUser | null>(null);
    /** Set by the form. Unsaved changes keep the panel open until they are saved or cancelled. */
    const hasChanges = useRef(false);

    const row = opened && listed.find((user) => user.id === opened.user.id);
    // An account can leave the list while it is open, for example once it is deactivated.
    const { data: fetched } = useQuery({
        queryKey: ['users', 'account', opened?.user.id, opened?.user.email],
        queryFn: () => (opened ? fetchAccount(opened.user) : null),
        enabled: Boolean(opened) && !row,
    });
    const user = opened && (row ?? fetched ?? opened.user);

    const isHeldOpen = useCallback((): boolean => {
        if (!hasChanges.current) return false;
        toast.info('Perubahan profil belum disimpan. Simpan atau Batal dulu.');
        return true;
    }, []);

    const open = useCallback((next: User, isEditing = false) => {
        if (!isHeldOpen()) setOpened({ user: next, isEditing });
    }, [isHeldOpen]);
    /** False when unsaved changes kept it open. */
    const close = useCallback((): boolean => {
        if (isHeldOpen()) return false;
        setOpened(null);
        return true;
    }, [isHeldOpen]);
    const setEditing = useCallback((isEditing: boolean) => {
        hasChanges.current = false;
        setOpened((prev) => prev && { ...prev, isEditing });
    }, []);
    /** Shows the saved profile at once, also for an account that is not in the list. */
    const showSaved = useCallback((saved: Partial<User>) => {
        hasChanges.current = false;
        setOpened((prev) => prev && { user: { ...prev.user, ...saved }, isEditing: false });
    }, []);
    const onHasChanges = useCallback((value: boolean) => { hasChanges.current = value; }, []);

    return { user, isEditing: opened?.isEditing ?? false, open, close, setEditing, showSaved, onHasChanges };
}
