import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { ActionCommandCenter } from '../ActionCommandCenter';
import type { ActionItem } from '../types/action-item.types';

const mocks = vi.hoisted(() => {
    const state = {
        items: [] as ActionItem[],
        markOpened: vi.fn(),
        unmarkOpened: vi.fn(),
        navigate: vi.fn(),
        /** Same split as the real hook: snoozed and opened items are set aside and not counted. */
        useActionItems: () => {
            const items = state.items;
            const activeItems = items.filter(i => !i.isSnoozed && !i.isOpened);
            return {
                items,
                activeItems,
                setAsideItems: items.filter(i => i.isSnoozed || i.isOpened),
                counts: {
                    critical: activeItems.filter(i => i.urgency === 'CRITICAL').length,
                    high: activeItems.filter(i => i.urgency === 'HIGH').length,
                    normal: activeItems.filter(i => i.urgency === 'NORMAL').length,
                    total: activeItems.length,
                },
                isLoading: false,
                refetch: vi.fn(),
            };
        },
    };
    return state;
});

const hardwareItem = (overrides: Partial<ActionItem> = {}): ActionItem => ({
    id: 'action-1',
    entityType: 'HARDWARE_REQUEST',
    title: 'Hardware Approval Pending',
    description: 'Request HR-2026-0016',
    urgency: 'HIGH',
    entityId: 'hr-123',
    link: '/hardware/123',
    createdAt: new Date().toISOString(),
    ...overrides,
});

vi.mock('@/features/notifications/hooks/useActionItems', () => ({ useActionItems: mocks.useActionItems }));
vi.mock('../../../features/notifications/hooks/useActionItems', () => ({ useActionItems: mocks.useActionItems }));

vi.mock('../../../features/notifications/hooks/useOpenActionItem', () => ({
    useOpenActionItem: () => ({ markOpened: mocks.markOpened, unmarkOpened: mocks.unmarkOpened, isPending: false }),
}));

vi.mock('../../../features/notifications/hooks/useReminderEngine', () => ({
    useReminderEngine: vi.fn(),
}));

vi.mock('../../../features/notifications/hooks/useCategorySettings', () => ({
    useCategorySettings: () => ({
        settings: { TICKET: true, HARDWARE_REQUEST: true },
        updateSettings: vi.fn(),
        isUpdating: false,
    }),
}));

vi.mock('@/stores/useAuth', () => ({
    useAuth: () => ({
        user: { role: 'ADMIN' },
    }),
}));

vi.mock('react-router-dom', async (importOriginal) => ({
    ...(await importOriginal<typeof import('react-router-dom')>()),
    useNavigate: () => mocks.navigate,
}));

describe('ActionCommandCenter (De-slopped Panel)', () => {
    let queryClient: QueryClient;

    beforeEach(() => {
        queryClient = new QueryClient({
            defaultOptions: { queries: { retry: false } },
        });
        mocks.items = [hardwareItem()];
        mocks.markOpened.mockClear();
        mocks.navigate.mockClear();
    });

    const renderOpen = () => {
        render(
            <QueryClientProvider client={queryClient}>
                <MemoryRouter>
                    <ActionCommandCenter />
                </MemoryRouter>
            </QueryClientProvider>
        );
        fireEvent.click(screen.getByRole('button', { name: /Action Command Center/i }));
    };

    it('opens popover on clicking trigger and shows clean tabs and rows', async () => {
        renderOpen();

        // Header shows clean title and high urgency badge
        expect(screen.getByText('Action Items')).toBeInTheDocument();
        expect(screen.getByText('1 penting')).toBeInTheDocument();

        // Tabs show counts in clean (n) format
        expect(screen.getByText('Semua')).toBeInTheDocument();
        expect(screen.getAllByText('Hardware')).toHaveLength(2); // In tab and in row
        expect(screen.getAllByText('(1)')).toHaveLength(2); // In Semua and in Hardware tab

        // Row item renders cleanly
        expect(screen.getByText('Hardware Approval Pending')).toBeInTheDocument();
        expect(screen.getByText('Request HR-2026-0016')).toBeInTheDocument();

        // Slop tells must not exist
        expect(screen.queryByText(/klik untuk membuka/i)).not.toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Buka' })).toBeInTheDocument();
    });

    it('opening an item marks it opened and goes to its page', () => {
        renderOpen();

        fireEvent.click(screen.getByRole('button', { name: 'Buka' }));

        expect(mocks.markOpened).toHaveBeenCalledWith(expect.objectContaining({ id: 'action-1' }));
        expect(mocks.navigate).toHaveBeenCalledWith('/hardware/123');
    });

    it('keeps opened items out of the badge and the counts, in a folded section', () => {
        mocks.items = [
            hardwareItem(),
            hardwareItem({ id: 'action-2', title: 'Instalasi Hardware: HR-2', isOpened: true, openedUntil: new Date(Date.now() + 3_600_000).toISOString() }),
        ];
        renderOpen();

        expect(screen.getAllByText('(1)')).toHaveLength(2);
        expect(screen.queryByText('Instalasi Hardware: HR-2')).not.toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: /Sudah dibuka \/ ditunda \(1\)/ }));

        expect(screen.getByText('Instalasi Hardware: HR-2')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /Tampilkan lagi/ })).toBeInTheDocument();
    });

    it('opening an already opened item does not mark it again', () => {
        mocks.items = [hardwareItem({ isOpened: true, openedUntil: new Date(Date.now() + 3_600_000).toISOString() })];
        renderOpen();

        fireEvent.click(screen.getByRole('button', { name: /Sudah dibuka \/ ditunda/ }));
        fireEvent.click(screen.getByRole('button', { name: 'Buka' }));

        expect(mocks.markOpened).not.toHaveBeenCalled();
        expect(mocks.navigate).toHaveBeenCalledWith('/hardware/123');
    });
});
