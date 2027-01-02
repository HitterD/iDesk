import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import api from '@/lib/api';
import type { User } from '@/types/admin.types';
import { DEFAULT_PRESET_NAME } from './access-rules';
import { getRoleLabel } from './agent-types';
import { siteIdOf, type BulkChange } from './bulk-plan';
import { UNDO_MS, serverMessage } from './useAccessChange';

/** Changes that need one request per account go out a few at a time. */
const PARALLEL_REQUESTS = 5;
const NAMES_IN_TOAST = 2;
/** The outcome is reported once, by name, instead of one toast per failed request. */
const QUIET = { skipToast: true } as const;
const FALLBACK_ERROR = 'Perubahan gagal disimpan. Coba lagi.';

interface Outcome {
    failed: User[];
    reason?: string;
}

type Send = (user: User) => Promise<unknown>;

async function sendEach(users: readonly User[], send: Send): Promise<Outcome> {
    const failed: User[] = [];
    let reason: string | undefined;
    for (let start = 0; start < users.length; start += PARALLEL_REQUESTS) {
        const batch = users.slice(start, start + PARALLEL_REQUESTS);
        const results = await Promise.allSettled(batch.map(send));
        results.forEach((result, i) => {
            if (result.status === 'fulfilled') return;
            failed.push(batch[i]);
            reason ??= serverMessage(result.reason);
        });
    }
    return { failed, reason };
}

const idsOf = (users: readonly User[]) => users.map((user) => user.id);

/** One account keeps "Admin" as the recorded reason, several are recorded as a bulk change. */
async function sendStatus(users: readonly User[], isActive: boolean): Promise<Outcome> {
    if (users.length === 1) await api.patch(`/users/${users[0].id}/status`, { isActive }, QUIET);
    else await api.post('/users/bulk-status', { userIds: idsOf(users), isActive }, QUIET);
    return { failed: [] };
}

async function sendBulkPreset(users: readonly User[], presetId: string): Promise<Outcome> {
    const { data } = await api.post<{ updated: number }>('/permissions/bulk-apply', { userIds: idsOf(users), presetId }, QUIET);
    // The server only counts, so a shortfall keeps everyone selected; retrying is harmless.
    return data.updated < users.length
        ? { failed: [...users], reason: `Preset baru terpasang untuk ${data.updated} dari ${users.length} user. Cek lagi lalu ulangi.` }
        : { failed: [] };
}

async function sendDelete(users: readonly User[]): Promise<Outcome> {
    await api.post('/users/bulk-delete', { userIds: idsOf(users) }, QUIET);
    return { failed: [] };
}

function send(change: BulkChange, users: readonly User[]): Promise<Outcome> {
    switch (change.action) {
        case 'role': return sendEach(users, (user) => api.patch(`/users/${user.id}/role`, { role: change.role }, QUIET));
        case 'site': return sendEach(users, (user) => api.patch(`/users/${user.id}`, { siteId: change.site.id }, QUIET));
        case 'preset': return sendBulkPreset(users, change.preset.id);
        case 'deactivate': return sendStatus(users, false);
        case 'activate': return sendStatus(users, true);
        case 'delete': return sendDelete(users);
    }
}

/** Puts each account back to what it had before; a deletion has no way back. */
function undoOf(change: BulkChange, users: readonly User[]): (() => Promise<Outcome>) | undefined {
    switch (change.action) {
        case 'role': return () => sendEach(users, ({ id, role, appliedPresetId }) =>
            api.patch(`/users/${id}/role`, appliedPresetId ? { role, presetId: appliedPresetId } : { role }, QUIET));
        case 'site': return () => sendEach(users, (user) => api.patch(`/users/${user.id}`, { siteId: siteIdOf(user) ?? '' }, QUIET));
        case 'preset': return () => sendEach(users, ({ id, appliedPresetId }) => (appliedPresetId
            ? api.post(`/permissions/users/${id}/preset/${appliedPresetId}`, undefined, QUIET)
            : api.delete(`/permissions/users/${id}/preset`, QUIET)));
        case 'deactivate': return () => sendStatus(users, true);
        case 'activate': return () => sendStatus(users, false);
        case 'delete': return undefined;
    }
}

const who = (users: readonly User[]) => (users.length === 1 ? users[0].fullName : `${users.length} user`);

function doneMessage(change: BulkChange, users: readonly User[]): string {
    switch (change.action) {
        case 'role': return `${who(users)} sekarang ${getRoleLabel(change.role)}, preset ${DEFAULT_PRESET_NAME[change.role]}.`;
        case 'preset': return `Preset ${who(users)} sekarang ${change.preset.name}.`;
        case 'site': return `${who(users)} pindah ke ${change.site.code}.`;
        case 'deactivate': return `${who(users)} dinonaktifkan dan tidak bisa login.`;
        case 'activate': return `${who(users)} aktif lagi.`;
        case 'delete': return `${who(users)} dihapus permanen.`;
    }
}

function failedMessage(saved: number, { failed, reason }: Outcome): string {
    const names = failed.slice(0, NAMES_IN_TOAST).map((user) => user.fullName).join(', ');
    const rest = failed.length - NAMES_IN_TOAST;
    return `${saved} berhasil, ${failed.length} gagal: ${names}${rest > 0 ? ` dan ${rest} lainnya` : ''}. ${reason ?? ''}`.trim();
}

/** Saves a planned change for one or many accounts, reports it by name and offers undo. */
export function useBulkActions() {
    const queryClient = useQueryClient();
    const { mutateAsync, isPending } = useMutation({
        mutationFn: (save: () => Promise<Outcome>) => save(),
        onSettled: () => Promise.all(['users', 'agent-stats', 'user-permissions', 'my-permissions']
            .map((key) => queryClient.invalidateQueries({ queryKey: [key] }))),
    });

    /** A rejected request means none of them was saved. */
    const attempt = async (users: readonly User[], save: () => Promise<Outcome>): Promise<Outcome> => {
        try {
            return await mutateAsync(save);
        } catch (error) {
            return { failed: [...users], reason: serverMessage(error) };
        }
    };

    const undo = async (users: readonly User[], save: () => Promise<Outcome>): Promise<void> => {
        const outcome = await attempt(users, save);
        if (outcome.failed.length === 0) toast.success(`Perubahan untuk ${who(users)} diurungkan.`);
        else toast.error(`Belum semua diurungkan. ${failedMessage(users.length - outcome.failed.length, outcome)}`);
    };

    /** Resolves to the users whose change was not saved. */
    const run = async (change: BulkChange, users: readonly User[]): Promise<User[]> => {
        const outcome = await attempt(users, () => send(change, users));
        const failedIds = new Set(idsOf(outcome.failed));
        const saved = users.filter((user) => !failedIds.has(user.id));
        if (saved.length === 0) {
            toast.error(outcome.reason ?? FALLBACK_ERROR);
            return outcome.failed;
        }
        const revert = undoOf(change, saved);
        const options = revert && { duration: UNDO_MS, action: { label: 'Urungkan', onClick: () => void undo(saved, revert) } };
        if (outcome.failed.length === 0) toast.success(doneMessage(change, saved), options);
        else toast.warning(failedMessage(saved.length, outcome), options);
        return outcome.failed;
    };

    return { run, isSaving: isPending };
}
