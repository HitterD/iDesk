import { useMemo } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import api from '@/lib/api';
import type { TicketModule } from '@/types/ticket.types';
import { toPayload, type ModuleDraft } from './moduleModel';

type ApiError = { response?: { data?: { message?: unknown } } };
const errorText = (err: ApiError, fallback: string) => {
    const msg = err.response?.data?.message;
    if (!msg) return fallback;
    return typeof msg === 'string' ? msg : JSON.stringify(msg);
};

export function useTicketModules() {
    const modules = useQuery<TicketModule[]>({
        queryKey: ['ticket-modules', 'admin'],
        queryFn: async () => (await api.get('/ticket-modules/admin')).data,
    });
    const agents = useQuery<{ id: string; fullName?: string }[]>({
        queryKey: ['agents', 'all'],
        queryFn: async () => (await api.get('/users/agents')).data,
        staleTime: 60_000,
    });
    const nameById = useMemo(() => new Map((agents.data ?? []).map((a) => [a.id, a.fullName])), [agents.data]);
    return { modules: modules.data ?? [], isLoading: modules.isLoading, nameOf: (id: string) => nameById.get(id) };
}

export function useModuleActions(onSaved: () => void) {
    const queryClient = useQueryClient();
    const refresh = () => queryClient.invalidateQueries({ queryKey: ['ticket-modules'] });
    const save = useMutation({
        mutationFn: ({ id, draft }: { id?: string; draft: ModuleDraft }) =>
            id ? api.patch(`/ticket-modules/${id}`, toPayload(draft)) : api.post('/ticket-modules', toPayload(draft)),
        onSuccess: (_res, { id }) => {
            void refresh();
            toast.success(id ? 'Modul tiket diperbarui' : 'Modul tiket dibuat');
            onSaved();
        },
        onError: (err: ApiError) => toast.error(errorText(err, 'Gagal menyimpan modul tiket')),
    });
    const remove = useMutation({
        mutationFn: (id: string) => api.delete(`/ticket-modules/${id}`),
        onSuccess: () => { void refresh(); toast.success('Modul tiket dihapus'); },
        onError: (err: ApiError) => toast.error(errorText(err, 'Gagal menghapus modul')),
    });
    const setActive = useMutation({
        mutationFn: ({ id, active }: { id: string; active: boolean }) => api.patch(`/ticket-modules/${id}`, { isActive: active }),
        onSuccess: () => { void refresh(); toast.success('Status modul diubah'); },
        onError: (err: ApiError) => toast.error(errorText(err, 'Gagal mengubah status')),
    });
    return { save, remove, setActive };
}
