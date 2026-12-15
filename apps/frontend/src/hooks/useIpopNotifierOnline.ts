import { useQuery } from '@tanstack/react-query';
import api from '@/lib/api';

const PRESENCE_REFRESH_MS = 30_000;

/**
 * True while this user's iPop Notifier (desktop app) is online. It already alerts on the desktop, so the app's own
 * in-app toasts stay silent then. Unknown (loading, offline, error) counts as not online: the sound plays as usual.
 */
export function useIpopNotifierOnline(): boolean {
    const { data } = useQuery({
        queryKey: ['ipop-notifier-presence'],
        queryFn: async () => {
            const res = await api.get<{ online?: boolean }>('/notifications/push/notifier-presence', { skipToast: true });
            return res.data?.online === true;
        },
        staleTime: PRESENCE_REFRESH_MS,
        refetchInterval: PRESENCE_REFRESH_MS,
        refetchIntervalInBackground: false,
        retry: false,
    });
    return data === true;
}
