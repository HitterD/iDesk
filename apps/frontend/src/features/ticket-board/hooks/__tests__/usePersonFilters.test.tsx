import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import api from '@/lib/api';
import { usePersonFilters } from '../usePersonFilters';

vi.mock('@/lib/api', () => ({ default: { get: vi.fn() } }));
vi.mock('@/stores/useAuth', () => ({
    useAuth: () => ({ user: { id: 'dev-1', fullName: 'Dev Oracle', avatarUrl: null } }),
}));
vi.mock('@/hooks/useDebounce', () => ({ useDebounce: (v: string) => v }));

const wrapper = () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
};

describe('usePersonFilters', () => {
    beforeEach(() => {
        vi.mocked(api.get).mockReset();
    });

    it('forwards dev queue scope to both requester search and URL chip ID resolution', async () => {
        vi.mocked(api.get).mockImplementation(async (_url, config) => {
            const params = (config as { params?: { ids?: string } } | undefined)?.params ?? {};
            if (params.ids) {
                return { data: [{ id: 'krw-user', fullName: 'Budi KRW', site: { code: 'KRW' }, department: { name: 'Ops' } }] };
            }
            return { data: [{ id: 'spj-user', fullName: 'Ani SPJ', site: { code: 'SPJ' }, department: { name: 'Fin' } }] };
        });

        const { result } = renderHook(
            () => usePersonFilters([], ['krw-user'], vi.fn(), [], vi.fn(), { queue: 'oracle' }),
            { wrapper: wrapper() },
        );

        await waitFor(() => expect(result.current.requester.nameOf('krw-user')).toBe('Budi KRW'));

        expect(vi.mocked(api.get)).toHaveBeenCalledWith('/users/requesters', {
            params: { q: undefined, limit: 20, queue: 'oracle' },
        });
        expect(vi.mocked(api.get)).toHaveBeenCalledWith('/users/requesters', {
            params: { ids: 'krw-user', limit: 50, queue: 'oracle' },
        });
    });
});
