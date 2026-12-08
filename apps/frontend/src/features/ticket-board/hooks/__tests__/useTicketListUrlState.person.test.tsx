import type { ReactNode } from 'react';
import { act, renderHook } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { useTicketListUrlState } from '../useTicketListUrlState';

const wrapper = (entry: string) => ({ children }: { children: ReactNode }) => (
    <MemoryRouter initialEntries={[entry]}>{children}</MemoryRouter>
);

const useBoth = () => ({ state: useTicketListUrlState(), location: useLocation() });

describe('useTicketListUrlState Pemohon / PIC filters', () => {
    it('restores requesterIds and assignedToIds from the URL', () => {
        const { result } = renderHook(useBoth, { wrapper: wrapper('/tickets/list?req=a,b,a&pic=unassigned,c') });
        expect(result.current.state.requesterIds).toEqual(['a', 'b']);
        expect(result.current.state.assignedToIds).toEqual(['unassigned', 'c']);
    });

    it('writes the selection to the URL and removes it when cleared', () => {
        const { result } = renderHook(useBoth, { wrapper: wrapper('/tickets/list?filter=assigned_to_me') });
        act(() => { result.current.state.setRequesterIds(['a', 'b']); result.current.state.setAssignedToIds(['unassigned']); });
        const params = new URLSearchParams(result.current.location.search);
        expect(params.get('req')).toBe('a,b');
        expect(params.get('pic')).toBe('unassigned');
        expect(params.get('filter')).toBe('assigned_to_me');

        act(() => { result.current.state.setRequesterIds([]); result.current.state.setAssignedToIds([]); });
        expect(result.current.location.search).toBe('?filter=assigned_to_me');
    });

    it('caps restored req and pic lists at 50 unique entries to match backend limits', () => {
        const ids = Array.from({ length: 55 }, (_, i) => `id-${i}`).join(',');
        const { result } = renderHook(useBoth, { wrapper: wrapper(`/tickets/list?req=${ids}&pic=${ids}`) });
        expect(result.current.state.requesterIds).toHaveLength(50);
        expect(result.current.state.assignedToIds).toHaveLength(50);
        expect(result.current.state.requesterIds[49]).toBe('id-49');
    });
});
