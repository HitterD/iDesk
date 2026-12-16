import { useMutation, useQueryClient } from '@tanstack/react-query';
import api from '@/lib/api';
import { queryKeys } from '@/lib/queryKeys';
import { ActionItem, ActionItemsResponse } from '@/components/notifications/types/action-item.types';

const OPENED_ENDPOINT = '/notifications/action-items/opened';

interface OpenedVariables {
    item: ActionItem;
    opened: boolean;
}

/** Recounts the badge the way the server does: snoozed and opened items do not count. */
function withOpened(data: ActionItemsResponse, itemId: string, opened: boolean): ActionItemsResponse {
    const items = data.items.map(i => (i.id === itemId ? { ...i, isOpened: opened && !i.isSnoozed } : i));
    const active = items.filter(i => !i.isSnoozed && !i.isOpened);
    return {
        items,
        counts: {
            critical: active.filter(i => i.urgency === 'CRITICAL').length,
            high: active.filter(i => i.urgency === 'HIGH').length,
            normal: active.filter(i => i.urgency === 'NORMAL').length,
            total: active.length,
        },
    };
}

/**
 * Opening an action item takes it off the badge until tomorrow 08:00; it comes back then if the work is
 * still pending, and leaves for good once it is done. `opened: false` puts it back on the list right away.
 */
export function useOpenActionItem() {
    const queryClient = useQueryClient();
    const key = queryKeys.notifications.actionItems();

    const mutation = useMutation({
        mutationFn: async ({ item, opened }: OpenedVariables) => {
            const body = { entityType: item.entityType, itemId: item.id };
            const response = opened
                ? await api.post(OPENED_ENDPOINT, body)
                : await api.delete(OPENED_ENDPOINT, { data: body });
            return response.data;
        },
        onMutate: async ({ item, opened }) => {
            await queryClient.cancelQueries({ queryKey: key });
            const previous = queryClient.getQueryData<ActionItemsResponse>(key);
            if (previous) queryClient.setQueryData(key, withOpened(previous, item.id, opened));
            return { previous };
        },
        onError: (_error, _variables, context) => {
            if (context?.previous) queryClient.setQueryData(key, context.previous);
        },
        onSettled: () => {
            queryClient.invalidateQueries({ queryKey: key });
        },
    });

    return {
        markOpened: (item: ActionItem) => mutation.mutate({ item, opened: true }),
        unmarkOpened: (item: ActionItem) => mutation.mutate({ item, opened: false }),
        isPending: mutation.isPending,
    };
}
