import React from 'react';
import { act, renderHook } from '@testing-library/react';
import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const handlers = new Map<string, Array<(payload?: unknown) => void>>();
const socket = {
    id: 'sock-self',
    connected: true,
    on: vi.fn((event: string, handler: (payload?: unknown) => void) => {
        handlers.set(event, [...(handlers.get(event) ?? []), handler]);
    }),
    off: vi.fn(),
    emit: vi.fn(),
    connect: vi.fn(),
    disconnect: vi.fn(),
};

vi.mock('socket.io-client', () => ({ io: vi.fn(() => socket) }));
vi.mock('@/lib/api', () => ({ default: { post: vi.fn(() => Promise.resolve({})) } }));
vi.mock('@/stores/useAuth', () => ({ useAuth: () => ({ user: { id: 'agent-123' } }) }));

const { useTicketSocket, TICKET_RESYNC_DEBOUNCE_MS } = await import('../useTicketSocket');

/** A Hardware / E-Form page reads its stage from ['request-flow', id]; every push about the ticket must reload it. */
describe('useTicketSocket and the request flow', () => {
    let queryClient: QueryClient;

    const mount = () => {
        queryClient = new QueryClient();
        queryClient.setQueryData(['request-flow', 'ticket-1'], { phase: 'review' });
        queryClient.setQueryData(['request-flow', 'ticket-2'], { phase: 'review' });
        renderHook(() => useTicketSocket({ ticketId: 'ticket-1' }), {
            wrapper: ({ children }: { children: React.ReactNode }) => (
                <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
            ),
        });
    };
    const push = (event: string, payload?: unknown) => {
        act(() => {
            (handlers.get(event) ?? []).forEach((handler) => handler(payload));
            vi.advanceTimersByTime(TICKET_RESYNC_DEBOUNCE_MS);
        });
    };
    const isStale = (ticketId: string) => queryClient.getQueryState(['request-flow', ticketId])?.isInvalidated;

    beforeEach(() => {
        vi.useFakeTimers();
        handlers.clear();
        mount();
    });
    afterEach(() => {
        vi.useRealTimers();
    });

    it.each([
        ['a system message', 'ticket:newMessage', { ticketId: 'ticket-1', message: { id: 's-1', isSystemMessage: true } }],
        ['a status change', 'ticket:statusChanged', { ticketId: 'ticket-1', status: 'IN_PROGRESS' }],
        ['a ticket update', 'ticket:updated', { ticketId: 'ticket-1' }],
        ['a notification', 'notification:new', { ticketId: 'ticket-1' }],
        ['a reconnect', 'connect', undefined],
    ])('reloads the flow of the open ticket on %s', (_name, event, payload) => {
        push(event, payload);

        expect(isStale('ticket-1')).toBe(true);
        expect(isStale('ticket-2')).toBe(false);
    });

    it('leaves the flow alone for a plain chat message', () => {
        push('ticket:newMessage', { ticketId: 'ticket-1', message: { id: 'm-1', isSystemMessage: false } });

        expect(isStale('ticket-1')).toBe(false);
    });
});
