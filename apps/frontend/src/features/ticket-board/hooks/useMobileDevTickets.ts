import { useQuery, keepPreviousData } from '@tanstack/react-query';
import api from '@/lib/api';
import type { Ticket } from './useTickets';

export interface MobileDevTicketsParams {
    page: number;
    limit: number;
    sortBy: string;
    sortOrder: 'ASC' | 'DESC';
    search: string;
    /** Server-side "Tiket yang saya buat" / "My Tasks" filters, so paging and totals stay right. */
    createdByMe?: boolean;
    assignedToMe?: boolean;
    /** List filters, applied by the server so they cover every page (status may be a comma list). */
    status?: string;
    priority?: string;
    /** Overdue card: past the SLA deadline, including open tickets whose projected deadline passed. */
    overdue?: boolean;
    siteIds?: string[];
    /** Pemohon / PIC multi-select filters (PIC may include 'unassigned'). */
    requesterIds?: string[];
    assignedToIds?: string[];
}

export interface MobileDevTicketsResponse {
    data: Ticket[];
    meta: {
        total: number;
        page: number;
        limit: number;
        totalPages: number;
        hasNextPage: boolean;
        hasPrevPage: boolean;
    };
}

async function fetchMobileDevTickets(params: MobileDevTicketsParams): Promise<MobileDevTicketsResponse> {
    const response = await api.get('/tickets/paginated/mobile-dev', {
        params: {
            page: params.page,
            limit: params.limit,
            sortBy: params.sortBy,
            sortOrder: params.sortOrder,
            search: params.search || undefined,
            createdByMe: params.createdByMe || undefined,
            assignedToMe: params.assignedToMe || undefined,
            status: params.status || undefined,
            priority: params.priority || undefined,
            overdue: params.overdue || undefined,
            siteIds: params.siteIds?.length ? params.siteIds : undefined,
            requesterIds: params.requesterIds?.length ? params.requesterIds : undefined,
            assignedToIds: params.assignedToIds?.length ? params.assignedToIds : undefined,
        },
        // siteIds=a&siteIds=b, as PaginationDto expects.
        paramsSerializer: { indexes: null },
    });
    return response.data;
}

export function useMobileDevTickets(params: MobileDevTicketsParams) {
    return useQuery({
        queryKey: ['tickets', 'mobile-dev', params.page, params.limit, params.sortBy, params.sortOrder, params.search, params.createdByMe ?? false, params.assignedToMe ?? false, params.status ?? '', params.priority ?? '', params.overdue ?? false, params.siteIds ?? [], params.requesterIds ?? [], params.assignedToIds ?? []],
        queryFn: () => fetchMobileDevTickets(params),
        placeholderData: keepPreviousData,
        staleTime: 30_000,
    });
}
