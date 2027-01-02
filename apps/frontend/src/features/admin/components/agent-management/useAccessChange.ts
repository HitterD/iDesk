import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import api from '@/lib/api';
import type { PermissionPreset } from '@/hooks/usePermissions';
import type { User } from '@/types/admin.types';
import { DEFAULT_PRESET_NAME } from './access-rules';
import { getRoleLabel, type UserRoleKey } from './agent-types';

export const serverMessage = (error: unknown): string | undefined => {
    const message = (error as { response?: { data?: { message?: unknown } } } | null)?.response?.data?.message;
    return typeof message === 'string' ? message : undefined;
};

/** Long enough to read the message and notice a wrong name. */
export const UNDO_MS = 8_000;

interface AccessChange {
    userId: string;
    send: () => Promise<unknown>;
    message: string;
    undo?: AccessChange;
}

const sendRole = (userId: string, role: string, presetId?: string | null) =>
    api.patch(`/users/${userId}/role`, presetId ? { role, presetId } : { role });

/** Without an id: back to no preset, which has its own endpoint. */
const sendPreset = (userId: string, presetId?: string | null) =>
    presetId ? api.post(`/permissions/users/${userId}/preset/${presetId}`) : api.delete(`/permissions/users/${userId}/preset`);

/** Saves a role or preset picked in the user table, one account at a time, with undo. */
export function useAccessChange() {
    const queryClient = useQueryClient();
    const [savingIds, setSavingIds] = useState<ReadonlySet<string>>(new Set());

    const { mutateAsync } = useMutation({
        mutationFn: (change: AccessChange) => change.send(),
        onMutate: ({ userId }) => setSavingIds((ids) => new Set(ids).add(userId)),
        onError: (error) => toast.error(serverMessage(error) ?? 'Perubahan akses gagal disimpan. Coba lagi.'),
        // Keeps "Menyimpan" up until the list shows what the server has, so the old value never flashes back.
        onSettled: async (_data, _error, { userId }) => {
            await Promise.all([
                queryClient.invalidateQueries({ queryKey: ['users'] }),
                queryClient.invalidateQueries({ queryKey: ['user-permissions', userId] }),
                queryClient.invalidateQueries({ queryKey: ['my-permissions'] }),
            ]);
            setSavingIds((ids) => new Set([...ids].filter((id) => id !== userId)));
        },
    });

    async function save(change: AccessChange): Promise<void> {
        try {
            await mutateAsync(change);
        } catch {
            return; // onError has told the admin.
        }
        const { undo } = change;
        toast.success(change.message, undo && { duration: UNDO_MS, action: { label: 'Urungkan', onClick: () => void save(undo) } });
    }

    const changeRole = (user: User, role: UserRoleKey) => save({
        userId: user.id,
        send: () => sendRole(user.id, role),
        message: `${user.fullName} sekarang ${getRoleLabel(role)}, preset ${DEFAULT_PRESET_NAME[role]}.`,
        undo: {
            userId: user.id,
            send: () => sendRole(user.id, user.role, user.appliedPresetId),
            message: `${user.fullName} kembali menjadi ${getRoleLabel(user.role)}.`,
        },
    });

    const changePreset = (user: User, preset: PermissionPreset) => save({
        userId: user.id,
        send: () => sendPreset(user.id, preset.id),
        message: `Preset ${user.fullName} sekarang ${preset.name}.`,
        undo: {
            userId: user.id,
            send: () => sendPreset(user.id, user.appliedPresetId),
            message: `Preset ${user.fullName} kembali ke ${user.appliedPresetName ?? 'tanpa preset'}.`,
        },
    });

    return { savingIds, changeRole, changePreset };
}
