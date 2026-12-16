import { useMemo } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import api from '@/lib/api';
import { invalidateSlaClock } from '@/lib/slaCountdown';
import { DEFAULT_WORK_MINUTES_PER_DAY, sortConfigs, type BusinessHoursConfig, type SlaConfig } from './slaModel';

export interface SlaRowUpdate { id: string; responseTimeMinutes: number; resolutionTimeMinutes: number; businessHoursOnly: boolean }
export interface HoursUpdate { workDays: number[]; startTime: number; endTime: number; timezone: string }
export interface NewPriority { priority: string; responseTimeMinutes: number; resolutionTimeMinutes: number; businessHoursOnly: boolean }

const serverMessage = (error: unknown, fallback: string) => {
    const message = (error as { response?: { data?: { message?: unknown } } })?.response?.data?.message;
    return typeof message === 'string' ? message : fallback;
};

export function useSlaQueries() {
    const configs = useQuery<SlaConfig[]>({ queryKey: ['sla-configs'], queryFn: async () => (await api.get('/sla-config')).data });
    const hours = useQuery<BusinessHoursConfig>({ queryKey: ['business-hours'], queryFn: async () => (await api.get('/business-hours')).data });
    const sorted = useMemo(() => sortConfigs(configs.data ?? []), [configs.data]);
    // Durations in "hari kerja" convert with the saved working day, so a row never turns dirty just because the hours draft changed.
    const workMinutesPerDay = hours.data ? Math.max(60, hours.data.endTime - hours.data.startTime) : DEFAULT_WORK_MINUTES_PER_DAY;
    return { configs: sorted, hours: hours.data, workMinutesPerDay, isLoading: configs.isLoading || hours.isLoading, isError: configs.isError || hours.isError };
}

function useRefresh() {
    const queryClient = useQueryClient();
    return (key: 'sla-configs' | 'business-hours') => {
        void queryClient.invalidateQueries({ queryKey: [key] });
        invalidateSlaClock();
    };
}

/** One save for the whole page: changed priority rows and, if changed, the working hours. */
export function useSaveSla() {
    const refresh = useRefresh();
    return useMutation({
        mutationFn: async ({ rows, hours }: { rows: SlaRowUpdate[]; hours: HoursUpdate | null }) => {
            await Promise.all(rows.map(({ id, ...body }) => api.patch(`/sla-config/${id}`, body)));
            if (hours) await api.put('/business-hours', hours);
        },
        onSuccess: (_data, { hours }) => {
            toast.success('Pengaturan SLA tersimpan');
            refresh('sla-configs');
            if (hours) refresh('business-hours');
        },
        onError: (error) => {
            toast.error(serverMessage(error, 'Gagal menyimpan pengaturan SLA'));
            refresh('sla-configs');
        },
    });
}

export function useSlaActions() {
    const refresh = useRefresh();
    const reset = useMutation({
        mutationFn: async () => { await api.post('/sla-config/reset'); },
        onSuccess: () => { toast.success('Target SLA kembali ke bawaan'); refresh('sla-configs'); },
        onError: (error) => toast.error(serverMessage(error, 'Gagal mengembalikan target bawaan')),
    });
    const create = useMutation({
        mutationFn: async (body: NewPriority) => { await api.post('/sla-config', body); },
        onSuccess: () => { toast.success('Prioritas ditambahkan'); refresh('sla-configs'); },
        onError: (error) => toast.error(serverMessage(error, 'Gagal menambahkan prioritas')),
    });
    const remove = useMutation({
        mutationFn: async (id: string) => { await api.delete(`/sla-config/${id}`); },
        onSuccess: () => { toast.success('Prioritas dihapus'); refresh('sla-configs'); },
        onError: (error) => toast.error(serverMessage(error, 'Gagal menghapus prioritas')),
    });
    return { reset, create, remove };
}

export function useHolidayActions() {
    const refresh = useRefresh();
    const add = useMutation({
        mutationFn: async (date: string) => { await api.post('/business-hours/holidays', { date }); },
        onSuccess: () => { toast.success('Hari libur ditambahkan'); refresh('business-hours'); },
        onError: (error) => toast.error(serverMessage(error, 'Gagal menambahkan hari libur')),
    });
    const remove = useMutation({
        mutationFn: async (date: string) => { await api.delete(`/business-hours/holidays/${date}`); },
        onSuccess: () => { toast.success('Hari libur dihapus'); refresh('business-hours'); },
        onError: (error) => toast.error(serverMessage(error, 'Gagal menghapus hari libur')),
    });
    return { add, remove };
}
