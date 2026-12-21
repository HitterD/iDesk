import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';
import AppRoutes from '../../routes/AppRoutes';

// AppRoutes mounts the real layout, whose notification, presence and kanban hooks
// open socket.io through lib/socket and the feature sockets. With the real client
// every test here dialled localhost and kept reconnecting with no limit, and a
// reconnect timer could fire after jsdom was torn down and fail CI at random.
// One inert socket stands in for all of them: it never connects or emits events.
const fakeSocket = vi.hoisted(() => {
    const socket: Record<string, unknown> = {
        connected: false,
        active: false,
        id: undefined,
    };
    for (const method of ['on', 'off', 'once', 'emit', 'connect', 'disconnect', 'removeAllListeners']) {
        socket[method] = vi.fn(() => socket);
    }
    socket.io = { on: vi.fn(), off: vi.fn() };
    return socket;
});

vi.mock('socket.io-client', () => ({ io: vi.fn(() => fakeSocket) }));

vi.mock('@/lib/api', () => ({
    default: {
        get: vi.fn(() => Promise.resolve({ data: [] })),
        post: vi.fn(() => Promise.resolve({ data: {} })),
        patch: vi.fn(() => Promise.resolve({ data: {} })),
        delete: vi.fn(() => Promise.resolve({ data: {} })),
    },
}));

let mockPageAccess: Record<string, boolean> = {
    my_dashboard: true,
    oracle_k2_tickets: true,
    notifications: true,
};

vi.mock('@/hooks/usePermissions', () => ({
    useMyPermissions: () => ({
        data: {
            pageAccess: mockPageAccess,
        },
    }),
    useHasPermission: () => ({
        hasPermission: true,
        isLoading: false,
    }),
    useHasPageAccess: (key: string) => ({
        hasAccess: !!mockPageAccess[key],
        isLoading: false,
        isSystemAdmin: false,
    }),
}));

let mockUser = {
    id: 'user-oracle-1',
    role: 'AGENT_ORACLE',
    fullName: 'Oracle Agent',
    email: 'oracle@idesk.local',
};

vi.mock('@/stores/useAuth', () => {
    const state = () => ({
        user: mockUser,
        isAuthenticated: true,
        isSessionExpired: () => false,
        logout: vi.fn(),
    });
    // No getState: session restore skips verification here. setState is still called in its finally.
    const useAuth = Object.assign(
        (selector?: any) => (selector ? selector(state()) : state()),
        { setState: vi.fn() },
    );
    return { useAuth };
});

// Helper component to track current pathname in MemoryRouter
const LocationDisplay = () => {
    const location = useLocation();
    return <div data-testid="location-display">{location.pathname}</div>;
};

describe('Oracle K2 Route & Redirection Access', () => {
    beforeEach(() => {
        // The layout also polls the SJA desktop notifier on 127.0.0.1. Answer as if it is
        // not running, so no request leaves the test and a notifier running on a
        // developer's PC never has its pending redirect consumed.
        vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new TypeError('fetch failed'))));
        mockPageAccess = {
            my_dashboard: true,
            oracle_k2_tickets: true,
            notifications: true,
        };
        mockUser = {
            id: 'user-oracle-1',
            role: 'AGENT_ORACLE',
            fullName: 'Oracle Agent',
            email: 'oracle@idesk.local',
        };
    });

    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('allows AGENT_ORACLE to access /tickets/oracle-k2', async () => {
        const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        render(
            <QueryClientProvider client={qc}>
                <MemoryRouter initialEntries={['/tickets/oracle-k2']}>
                    <LocationDisplay />
                    <AppRoutes />
                </MemoryRouter>
            </QueryClientProvider>
        );

        expect(screen.queryByText(/Unauthorized/i)).not.toBeInTheDocument();
        expect(screen.getByTestId('location-display')).toHaveTextContent('/tickets/oracle-k2');
    });

    it('redirects AGENT_ORACLE from root (/) to their own dashboard', async () => {
        const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        render(
            <QueryClientProvider client={qc}>
                <MemoryRouter initialEntries={['/']}>
                    <LocationDisplay />
                    <AppRoutes />
                </MemoryRouter>
            </QueryClientProvider>
        );

        await waitFor(() => {
            expect(screen.getByTestId('location-display')).toHaveTextContent('/dashboard/me');
        }, { timeout: 4000 });
    });

    it('redirects AGENT_ORACLE from /dashboard to their own dashboard', async () => {
        const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        render(
            <QueryClientProvider client={qc}>
                <MemoryRouter initialEntries={['/dashboard']}>
                    <LocationDisplay />
                    <AppRoutes />
                </MemoryRouter>
            </QueryClientProvider>
        );

        await waitFor(() => {
            expect(screen.getByTestId('location-display')).toHaveTextContent('/dashboard/me');
        }, { timeout: 4000 });
    });

    it('redirects AGENT_ORACLE from /tickets/list to their own dashboard', async () => {
        const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        render(
            <QueryClientProvider client={qc}>
                <MemoryRouter initialEntries={['/tickets/list']}>
                    <LocationDisplay />
                    <AppRoutes />
                </MemoryRouter>
            </QueryClientProvider>
        );

        await waitFor(() => {
            expect(screen.getByTestId('location-display')).toHaveTextContent('/dashboard/me');
        }, { timeout: 4000 });
    });

    it('redirects AGENT_ORACLE from /kanban to their own dashboard', async () => {
        const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        render(
            <QueryClientProvider client={qc}>
                <MemoryRouter initialEntries={['/kanban']}>
                    <LocationDisplay />
                    <AppRoutes />
                </MemoryRouter>
            </QueryClientProvider>
        );

        await waitFor(() => {
            expect(screen.getByTestId('location-display')).toHaveTextContent('/dashboard/me');
        }, { timeout: 4000 });
    });
});
