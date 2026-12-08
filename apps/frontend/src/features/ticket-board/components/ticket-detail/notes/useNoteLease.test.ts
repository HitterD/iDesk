import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LEASE_CONFLICT_MESSAGE, useNoteLease } from './useNoteLease';

const api = vi.hoisted(() => ({ post: vi.fn(), put: vi.fn() }));
vi.mock('@/lib/api', () => ({ default: api }));

describe('useNoteLease', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        api.post.mockResolvedValue({ data: { sessionId: 's1', contentVersion: 2, document: { type: 'doc', content: [] } } });
        api.put.mockResolvedValue({ data: { contentVersion: 3 } });
    });

    it('refuses to acquire or save when editor base version is undefined instead of falling back to lease version', async () => {
        const { result } = renderHook(() => useNoteLease());
        let acquired: unknown;
        await act(async () => { acquired = await result.current.acquire('/tickets/t/notes/n1', undefined); });
        expect(acquired).toBeNull();
        expect(result.current.error).toBe(LEASE_CONFLICT_MESSAGE);
        expect(api.post).not.toHaveBeenCalled();

        await expect(act(async () => {
            await result.current.save('/tickets/t/notes/n1', { type: 'doc', content: [] }, undefined);
        })).rejects.toThrow(LEASE_CONFLICT_MESSAGE);
        expect(api.put).not.toHaveBeenCalled();
    });
});
