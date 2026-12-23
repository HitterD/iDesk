import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { toast } from 'sonner';
import api from '@/lib/api';
import { useTicketListMutations } from '../useTicketListMutations';
import { REQUEST_FLOW_FINAL_STEP_CODE } from '../../components/request-flow/requestFinalStep';

vi.mock('@/lib/api', () => ({
    default: {
        patch: vi.fn(),
        post: vi.fn(),
    },
}));

vi.mock('sonner', () => ({
    toast: {
        success: vi.fn(),
        error: vi.fn(),
        info: vi.fn(),
    },
}));

const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>
        {children}
    </QueryClientProvider>
);

describe('useTicketListMutations RESOLVED & 409 handling', () => {
    beforeEach(() => vi.clearAllMocks());

    it('PATCHes status before posting the "Tiket Dinyatakan Selesai" reply on ordinary tickets', async () => {
        const callOrder: string[] = [];
        vi.mocked(api.patch).mockImplementation(async () => {
            callOrder.push('patch');
            return { data: {} };
        });
        vi.mocked(api.post).mockImplementation(async () => {
            callOrder.push('post');
            return { data: {} };
        });

        const { result } = renderHook(() => useTicketListMutations([]), { wrapper });

        await act(async () => {
            await result.current.updateStatusMutation.mutateAsync({
                ticketId: 't-1',
                status: 'RESOLVED',
                resolutionNote: 'Sudah beres',
            });
        });

        expect(callOrder).toEqual(['patch', 'post']);
        expect(api.patch).toHaveBeenCalledWith(
            '/tickets/t-1/status',
            { status: 'RESOLVED', resolutionNote: 'Sudah beres' },
            { skipToast: true },
        );
        expect(api.post).toHaveBeenCalledWith('/tickets/t-1/reply', expect.any(FormData), expect.anything());
    });

    it('handles 409 REQUEST_FLOW_FINAL_STEP_REQUIRED in schedule phase: skips reply and opens final step callback', async () => {
        const onFinalStepRequired = vi.fn();
        vi.mocked(api.patch).mockRejectedValue({
            response: {
                status: 409,
                data: {
                    code: REQUEST_FLOW_FINAL_STEP_CODE,
                    phase: 'schedule',
                    slotsOffered: false,
                    message: 'Belum bisa diselesaikan: usulkan jadwal pemasangan dulu.',
                },
            },
        });

        const { result } = renderHook(() => useTicketListMutations([], { onFinalStepRequired }), { wrapper });

        await act(async () => {
            await result.current.updateStatusMutation.mutateAsync({
                ticketId: 't-hw-1',
                status: 'RESOLVED',
            }).catch((e) => e);
        });

        expect(api.post).not.toHaveBeenCalled();
        expect(onFinalStepRequired).toHaveBeenCalledWith('t-hw-1');
        expect(toast.error).not.toHaveBeenCalled();
    });

    it('handles 409 REQUEST_FLOW_FINAL_STEP_REQUIRED in review phase: skips reply and shows next-step toast', async () => {
        const onFinalStepRequired = vi.fn();
        vi.mocked(api.patch).mockRejectedValue({
            response: {
                status: 409,
                data: {
                    code: REQUEST_FLOW_FINAL_STEP_CODE,
                    phase: 'review',
                    message: 'Belum bisa diselesaikan: tinjau permintaan terlebih dahulu.',
                },
            },
        });

        const { result } = renderHook(() => useTicketListMutations([], { onFinalStepRequired }), { wrapper });

        await act(async () => {
            await result.current.updateStatusMutation.mutateAsync({
                ticketId: 't-hw-mgr',
                status: 'RESOLVED',
            }).catch((e) => e);
        });

        expect(api.post).not.toHaveBeenCalled();
        expect(onFinalStepRequired).not.toHaveBeenCalled();
        expect(toast.info).toHaveBeenCalledWith('Tinjau permintaan terlebih dahulu');
        expect(toast.error).not.toHaveBeenCalled();
    });

    it('handles 409 REQUEST_FLOW_FINAL_STEP_REQUIRED in install phase: skips reply and opens final step callback', async () => {
        const onFinalStepRequired = vi.fn();
        vi.mocked(api.patch).mockRejectedValue({
            response: {
                status: 409,
                data: {
                    code: REQUEST_FLOW_FINAL_STEP_CODE,
                    phase: 'install',
                    message: 'Tiket permintaan diselesaikan lewat tahap akhir pemasangan.',
                },
            },
        });

        const { result } = renderHook(() => useTicketListMutations([], { onFinalStepRequired }), { wrapper });

        await act(async () => {
            await result.current.updateStatusMutation.mutateAsync({
                ticketId: 't-hw-2',
                status: 'RESOLVED',
            }).catch((e) => e);
        });

        expect(api.post).not.toHaveBeenCalled();
        expect(onFinalStepRequired).toHaveBeenCalledWith('t-hw-2');
        expect(toast.error).not.toHaveBeenCalled();
    });
});
