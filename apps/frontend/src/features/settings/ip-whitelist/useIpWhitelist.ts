import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import api from '@/lib/api';
import type { IpDraft, IpWhitelistEntry } from './ipModel';

const body = (d: IpDraft) => ({ ...d, expiresAt: d.expiresAt || null });

export function useIpWhitelist() {
    const queryClient = useQueryClient();
    const refresh = () => {
        void queryClient.invalidateQueries({ queryKey: ['ip-whitelist'] });
        void queryClient.invalidateQueries({ queryKey: ['ip-whitelist-stats'] });
    };
    const entries = useQuery<IpWhitelistEntry[]>({ queryKey: ['ip-whitelist'], queryFn: async () => (await api.get('/ip-whitelist?includeInactive=true')).data });

    const save = useMutation({
        mutationFn: ({ id, draft }: { id?: string; draft: IpDraft }) => (id ? api.patch(`/ip-whitelist/${id}`, body(draft)) : api.post('/ip-whitelist', body(draft))),
        onSuccess: (_r, v) => { toast.success(v.id ? 'Aturan diperbarui' : 'Aturan ditambahkan'); refresh(); },
        onError: (_e, v) => toast.error(v.id ? 'Gagal memperbarui aturan' : 'Gagal menambahkan aturan'),
    });
    const remove = useMutation({
        mutationFn: (id: string) => api.delete(`/ip-whitelist/${id}`),
        onSuccess: () => { toast.success('Aturan dihapus'); refresh(); },
        onError: () => toast.error('Gagal menghapus aturan'),
    });
    const toggle = useMutation({
        mutationFn: ({ id, isActive }: { id: string; isActive: boolean }) => api.patch(`/ip-whitelist/${id}`, { isActive }),
        onSuccess: refresh,
        onError: () => toast.error('Gagal mengubah status aturan'),
    });
    return { entries: entries.data ?? [], isLoading: entries.isLoading, isFetching: entries.isFetching, refetch: entries.refetch, save, remove, toggle };
}

export async function testIp(ip: string): Promise<{ allowed: boolean; matchedRule?: string } | null> {
    try {
        return (await api.get('/ip-whitelist/test', { params: { ip } })).data;
    } catch {
        toast.error('Gagal menguji IP');
        return null;
    }
}
