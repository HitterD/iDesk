import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import api from '@/lib/api';
import { usePersonFilters } from '../usePersonFilters';

vi.mock('@/lib/api', () => ({ default: { get: vi.fn() } }));
vi.mock('@/stores/useAuth', () => ({
    useAuth: () => ({ user: { id: 'dev-1', fullName: 'Dev Oracle', avatarUrl: null } }),
}));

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

    it('drops stale unselected options during debounce and delayed search responses while keeping selected items', async () => {
        let resolveDelayed!: (value: { data: Array<{ id: string; fullName: string }> }) => void;
        const delayedPromise = new Promise<{ data: Array<{ id: string; fullName: string }> }>((resolve) => {
            resolveDelayed = resolve;
        });

        vi.mocked(api.get).mockImplementation(async (_url, config) => {
            const params = (config as { params?: { ids?: string; q?: string } } | undefined)?.params ?? {};
            if (params.ids) {
                return { data: [{ id: 'sel-user', fullName: 'Budi Terpilih' }] };
            }
            if (params.q === 'citra') {
                return delayedPromise;
            }
            return { data: [{ id: 'stale-user', fullName: 'Adi Lama' }] };
        });

        const { result } = renderHook(
            () => usePersonFilters([], ['sel-user'], vi.fn(), [], vi.fn()),
            { wrapper: wrapper() },
        );

        await waitFor(() => {
            expect(result.current.requester.isLoading).toBe(false);
            expect(result.current.requester.options.map((o) => o.id)).toContain('stale-user');
        });

        act(() => {
            result.current.requester.onSearch('citra');
        });

        // Immediately (while debouncing) and while the delayed request is in flight:
        // stale unselected option is removed, selected option & name remain preserved.
        expect(result.current.requester.isLoading).toBe(true);
        expect(result.current.requester.options.map((o) => o.id)).toEqual(['sel-user']);
        expect(result.current.requester.nameOf('sel-user')).toBe('Budi Terpilih');

        await waitFor(() => {
            expect(vi.mocked(api.get)).toHaveBeenCalledWith('/users/requesters', {
                params: { q: 'citra', limit: 20, queue: undefined },
            });
        });
        expect(result.current.requester.isLoading).toBe(true);
        expect(result.current.requester.options.map((o) => o.id)).toEqual(['sel-user']);

        await act(async () => {
            resolveDelayed({ data: [{ id: 'citra-user', fullName: 'Citra Baru' }] });
        });

        await waitFor(() => expect(result.current.requester.isLoading).toBe(false));
        expect(result.current.requester.options.map((o) => o.id)).toEqual(['citra-user']);
        expect(result.current.requester.nameOf('sel-user')).toBe('Budi Terpilih');
    });
});
