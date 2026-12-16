import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { useAgentPageParams } from './useAgentPageParams';

const setup = (initial = '/') => {
    const wrapper = ({ children }: { children: ReactNode }) => <MemoryRouter initialEntries={[initial]}>{children}</MemoryRouter>;
    return renderHook(() => ({ params: useAgentPageParams(), location: useLocation() }), { wrapper });
};

describe('useAgentPageParams', () => {
    it('starts on the Pengguna tab with active accounts and nothing in the URL', () => {
        const { result } = setup();
        expect(result.current.params).toMatchObject({ tab: 'pengguna', search: '', status: 'active', page: 1, pageSize: 50, site: 'ALL', role: 'ALL' });
        expect(result.current.location.search).toBe('');
    });

    it('reads tab, search, filters and page back from a shared link', () => {
        const { result } = setup('/?tab=kinerja&q=24&status=all&role=AGENT&site=JKT&page=3&size=20&view=table');
        expect(result.current.params).toMatchObject({ tab: 'kinerja', search: '24', status: 'all', role: 'AGENT', site: 'JKT', page: 3, pageSize: 20, viewMode: 'table' });
    });

    it('falls back to defaults for values it does not know', () => {
        const { result } = setup('/?tab=x&status=deleted&role=ROOT&page=-2&size=7&view=list');
        expect(result.current.params).toMatchObject({ tab: 'pengguna', status: 'active', role: 'ALL', page: 1, pageSize: 50, viewMode: 'grid' });
    });

    it('goes back to page 1 when the search changes, and leaves defaults out of the URL', () => {
        const { result } = setup('/?page=4');
        act(() => result.current.params.update({ q: '00000024' }));
        expect(result.current.params.page).toBe(1);
        expect(result.current.location.search).toBe('?q=00000024');
        act(() => result.current.params.update({ q: '' }));
        expect(result.current.location.search).toBe('');
    });

    it('keeps the page when only the page changes', () => {
        const { result } = setup('/?q=budi');
        act(() => result.current.params.update({ page: 2 }));
        expect(result.current.params).toMatchObject({ page: 2, search: 'budi' });
    });

    it('clears search and filters but keeps the tab', () => {
        const { result } = setup('/?tab=pengguna&q=ani&status=inactive&role=USER&site=JKT&size=100');
        act(() => result.current.params.resetListFilters());
        expect(result.current.params).toMatchObject({ search: '', status: 'active', role: 'ALL', site: 'ALL', pageSize: 100 });
    });
});
