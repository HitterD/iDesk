import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useSearchParams } from 'react-router-dom';
import { requestKindFromParam, requestKindToParam, type RequestKindFilter } from '../components/request-flow/requestKind';
import { MAX_PERSON_FILTER_SELECTIONS } from '../components/person-filter/PersonFilterPopover';
import type { SortField, SortOrder } from '../components/SortableHeader';

/** URL keys of a ticket list view; short so a restored or shared link stays readable. */
const PARAM = {
    search: 'q',
    status: 'status',
    priority: 'priority',
    overdue: 'overdue',
    sites: 'sites',
    type: 'type',
    requesters: 'req',
    assignees: 'pic',
    page: 'page',
    sort: 'sort',
    dir: 'dir',
} as const;

const SORT_FIELDS: readonly SortField[] = ['createdAt', 'updatedAt', 'priority', 'status', 'title', 'sla'];
const DEFAULT_SORT: SortField = 'createdAt';

/** Order a column starts in: SLA nearest deadline first, every other column newest / highest first. */
export const defaultSortOrder = (field: SortField): SortOrder => (field === 'sla' ? 'ASC' : 'DESC');

const parseSort = (raw: string | null): SortField =>
    SORT_FIELDS.includes(raw as SortField) ? (raw as SortField) : DEFAULT_SORT;

const parseDir = (raw: string | null, field: SortField): SortOrder =>
    raw === 'asc' ? 'ASC' : raw === 'desc' ? 'DESC' : defaultSortOrder(field);

const parseList = (raw: string | null): string[] =>
    Array.from(new Set((raw ?? '').split(',').map((v) => v.trim()).filter(Boolean))).slice(0, MAX_PERSON_FILTER_SELECTIONS);

const parsePage = (raw: string | null): number => {
    const page = Number.parseInt(raw ?? '', 10);
    return Number.isFinite(page) && page > 0 ? page : 1;
};

/**
 * Search, filters and page of a ticket list, mirrored into the URL (replace, no extra history entries).
 * Opening a ticket records the list's path + query as `state.from`, so "Back" lands on the same filtered
 * view instead of the unfiltered total; a reload keeps it too. Other params (view, filter scope) are kept.
 */
export function useTicketListUrlState() {
    const [searchParams, setSearchParams] = useSearchParams();

    const [searchQuery, setSearchQuery] = useState(() => searchParams.get(PARAM.search) ?? '');
    const [statusFilter, setStatusFilter] = useState(() => searchParams.get(PARAM.status) ?? '');
    const [priorityFilter, setPriorityFilter] = useState(() => searchParams.get(PARAM.priority) ?? '');
    const [overdueFilter, setOverdueFilter] = useState(() => searchParams.get(PARAM.overdue) === '1');
    const [selectedSites, setSelectedSites] = useState<string[]>(
        () => (searchParams.get(PARAM.sites) ?? '').split(',').filter(Boolean),
    );
    const [requestKind, setRequestKind] = useState<RequestKindFilter>(() => requestKindFromParam(searchParams.get(PARAM.type)));
    /** Pemohon (user ids) and PIC (user ids plus 'unassigned') multi-select filters. */
    const [requesterIds, setRequesterIds] = useState<string[]>(() => parseList(searchParams.get(PARAM.requesters)));
    const [assignedToIds, setAssignedToIds] = useState<string[]>(() => parseList(searchParams.get(PARAM.assignees)));
    const [currentPage, setCurrentPage] = useState(() => parsePage(searchParams.get(PARAM.page)));
    const [sortBy, setSortBy] = useState<SortField>(() => parseSort(searchParams.get(PARAM.sort)));
    const [sortOrder, setSortOrder] = useState<SortOrder>(() => parseDir(searchParams.get(PARAM.dir), parseSort(searchParams.get(PARAM.sort))));

    /** Same column flips the order; a new column starts in its own default order. Back to page 1. */
    const toggleSort = useCallback((field: SortField) => {
        if (field === sortBy) {
            setSortOrder((prev) => (prev === 'ASC' ? 'DESC' : 'ASC'));
        } else {
            setSortBy(field);
            setSortOrder(defaultSortOrder(field));
        }
        setCurrentPage(1);
    }, [sortBy]);

    // The header search opens a list with only its own search in the URL (and a fresh marker in the
    // navigation state): take that view as is, even when this list is already on screen.
    const headerSearch = (useLocation().state as { headerSearch?: number } | null)?.headerSearch;
    const appliedHeaderSearch = useRef(headerSearch);
    const skipNextSync = useRef(false);
    useEffect(() => {
        if (!headerSearch || headerSearch === appliedHeaderSearch.current) return;
        appliedHeaderSearch.current = headerSearch;
        skipNextSync.current = true;
        setSearchQuery(searchParams.get(PARAM.search) ?? '');
        setStatusFilter(searchParams.get(PARAM.status) ?? '');
        setPriorityFilter(searchParams.get(PARAM.priority) ?? '');
        setOverdueFilter(searchParams.get(PARAM.overdue) === '1');
        setSelectedSites((searchParams.get(PARAM.sites) ?? '').split(',').filter(Boolean));
        setRequestKind(requestKindFromParam(searchParams.get(PARAM.type)));
        setRequesterIds(parseList(searchParams.get(PARAM.requesters)));
        setAssignedToIds(parseList(searchParams.get(PARAM.assignees)));
        setCurrentPage(parsePage(searchParams.get(PARAM.page)));
        setSortBy(parseSort(searchParams.get(PARAM.sort)));
        setSortOrder(parseDir(searchParams.get(PARAM.dir), parseSort(searchParams.get(PARAM.sort))));
    }, [headerSearch, searchParams]);

    useEffect(() => {
        // The state above is being replaced by the header search's URL; do not write the old one back.
        if (skipNextSync.current) {
            skipNextSync.current = false;
            return;
        }
        const next = new URLSearchParams(searchParams);
        const put = (key: string, value: string) => (value ? next.set(key, value) : next.delete(key));
        put(PARAM.search, searchQuery.trim() ? searchQuery : '');
        put(PARAM.status, statusFilter);
        put(PARAM.priority, priorityFilter);
        put(PARAM.overdue, overdueFilter ? '1' : '');
        put(PARAM.sites, selectedSites.join(','));
        put(PARAM.type, requestKindToParam(requestKind));
        put(PARAM.requesters, requesterIds.join(','));
        put(PARAM.assignees, assignedToIds.join(','));
        put(PARAM.page, currentPage > 1 ? String(currentPage) : '');
        put(PARAM.sort, sortBy === DEFAULT_SORT ? '' : sortBy);
        put(PARAM.dir, sortOrder === defaultSortOrder(sortBy) ? '' : sortOrder.toLowerCase());
        // Also re-applies the state after a navigation that rewrote the query (scope tabs, view toggle).
        if (next.toString() !== searchParams.toString()) setSearchParams(next, { replace: true });
    }, [searchParams, setSearchParams, searchQuery, statusFilter, priorityFilter, overdueFilter, selectedSites, requestKind, requesterIds, assignedToIds, currentPage, sortBy, sortOrder]);

    return {
        searchQuery, setSearchQuery,
        statusFilter, setStatusFilter,
        priorityFilter, setPriorityFilter,
        overdueFilter, setOverdueFilter,
        selectedSites, setSelectedSites,
        requestKind, setRequestKind,
        requesterIds, setRequesterIds,
        assignedToIds, setAssignedToIds,
        currentPage, setCurrentPage,
        sortBy, sortOrder, toggleSort,
    };
}

/**
 * Back to page 1 when what the list shows changes, but never on mount: a page restored from the URL
 * survives (and React StrictMode's double effect run cannot reset it either).
 */
export function useResetPageOnChange(deps: readonly unknown[], setCurrentPage: (page: number) => void): void {
    const key = JSON.stringify(deps);
    const previous = useRef(key);
    useEffect(() => {
        if (previous.current === key) return;
        previous.current = key;
        setCurrentPage(1);
    }, [key, setCurrentPage]);
}
