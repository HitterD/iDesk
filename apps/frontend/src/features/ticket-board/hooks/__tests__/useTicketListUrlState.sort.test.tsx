import React from 'react';
import { act, renderHook } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { useTicketListUrlState } from '../useTicketListUrlState';

const wrapperAt = (url: string) => ({ children }: { children: React.ReactNode }) => (
    <MemoryRouter initialEntries={[url]}>{children}</MemoryRouter>
);

function useList() {
    return { ...useTicketListUrlState(), search: useLocation().search };
}

describe('useTicketListUrlState sort', () => {
    it('starts on newest created and keeps the URL clean', () => {
        const { result } = renderHook(useList, { wrapper: wrapperAt('/tickets/oracle-k2') });
        expect(result.current).toMatchObject({ sortBy: 'createdAt', sortOrder: 'DESC' });
        expect(result.current.search).toBe('');
    });

    it('SLA starts nearest deadline first, then flips, and the choice stays in the URL', () => {
        const { result } = renderHook(useList, { wrapper: wrapperAt('/tickets/oracle-k2?page=3') });

        act(() => result.current.toggleSort('sla'));
        expect(result.current).toMatchObject({ sortBy: 'sla', sortOrder: 'ASC', currentPage: 1 });
        let params = new URLSearchParams(result.current.search);
        expect(params.get('sort')).toBe('sla');
        expect(params.has('dir')).toBe(false);
        expect(params.has('page')).toBe(false);

        act(() => result.current.toggleSort('sla'));
        params = new URLSearchParams(result.current.search);
        expect(result.current.sortOrder).toBe('DESC');
        expect(params.get('dir')).toBe('desc');
    });

    it('restores the sort from a shared link and ignores an unknown field', () => {
        const restored = renderHook(useList, { wrapper: wrapperAt('/tickets/web-dev?sort=sla&dir=desc') });
        expect(restored.result.current).toMatchObject({ sortBy: 'sla', sortOrder: 'DESC' });

        const junk = renderHook(useList, { wrapper: wrapperAt('/tickets/web-dev?sort=password&dir=asc') });
        expect(junk.result.current).toMatchObject({ sortBy: 'createdAt', sortOrder: 'ASC' });
    });

    it('another column starts in its own default order', () => {
        const { result } = renderHook(useList, { wrapper: wrapperAt('/tickets/list?sort=sla') });
        act(() => result.current.toggleSort('priority'));
        expect(result.current).toMatchObject({ sortBy: 'priority', sortOrder: 'DESC' });
    });
});
