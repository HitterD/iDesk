import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ActionRow, formatReturnTime } from '../ActionRow';
import { ActionItem } from '../types/action-item.types';

describe('ActionRow Component (De-slopped)', () => {
    const queryClient = new QueryClient({
        defaultOptions: { queries: { retry: false } },
    });

    const renderWithQuery = (ui: React.ReactElement) => {
        return render(
            <QueryClientProvider client={queryClient}>
                {ui}
            </QueryClientProvider>
        );
    };

    const mockItem: ActionItem = {
        id: 'action-1',
        entityType: 'HARDWARE_REQUEST',
        title: 'Hardware Approval Pending',
        description: 'Request HR-2026-0016',
        urgency: 'HIGH',
        entityId: 'hr-123',
        link: '/hardware-requests/123',
        createdAt: new Date().toISOString(),
    };

    it('renders clean metadata without AI slop tells', () => {
        const onClick = vi.fn();
        renderWithQuery(<ActionRow item={mockItem} onClick={onClick} index={0} />);

        // Clean title and description
        expect(screen.getByText('Hardware Approval Pending')).toBeInTheDocument();
        expect(screen.getByText('Request HR-2026-0016')).toBeInTheDocument();
        expect(screen.getByText('Hardware')).toBeInTheDocument();
        expect(screen.getByText('Penting')).toBeInTheDocument();

        // Must NOT render redundant "Klik untuk membuka" text
        expect(screen.queryByText(/klik untuk membuka/i)).not.toBeInTheDocument();

        // Direct action button is clean "Buka" without decorative arrow
        const openBtn = screen.getByRole('button', { name: 'Buka' });
        expect(openBtn).toBeInTheDocument();
        expect(openBtn.textContent).toBe('Buka');

        // Snooze button exists
        expect(screen.getByTitle('Tunda reminder')).toBeInTheDocument();
    });

    it('calls onClick when clicking on row or action button', () => {
        const onClick = vi.fn();
        renderWithQuery(<ActionRow item={mockItem} onClick={onClick} index={0} />);

        const openBtn = screen.getByRole('button', { name: 'Buka' });
        fireEvent.click(openBtn);
        expect(onClick).toHaveBeenCalledTimes(1);
    });

    it('renders "Join" for Zoom entity items', () => {
        const zoomItem: ActionItem = {
            ...mockItem,
            id: 'zoom-1',
            entityType: 'ZOOM',
            title: 'Weekly Standup Zoom Meeting',
            urgency: 'NORMAL',
        };
        renderWithQuery(<ActionRow item={zoomItem} onClick={vi.fn()} index={0} />);

        expect(screen.getByRole('button', { name: 'Join' })).toBeInTheDocument();
        expect(screen.getByText('Zoom')).toBeInTheDocument();
    });

    it('an opened item says when it comes back and can be put back right away', () => {
        const opened: ActionItem = { ...mockItem, isOpened: true, openedUntil: new Date(Date.now() + 3_600_000).toISOString() };
        renderWithQuery(<ActionRow item={opened} onClick={vi.fn()} index={0} />);

        expect(screen.getByText(/Sudah dibuka, muncul lagi .* bila belum selesai/)).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /Tampilkan lagi/ })).toBeInTheDocument();
        expect(screen.queryByTitle('Tunda reminder')).not.toBeInTheDocument();
        // Its urgency is not shouted while it is set aside.
        expect(screen.queryByText('Penting')).not.toBeInTheDocument();
    });

    it('formats when a set-aside item returns', () => {
        const now = new Date('2026-12-16T10:00:00');
        expect(formatReturnTime(new Date('2026-12-16T14:30:00').toISOString(), now)).toMatch(/^14[.:]30$/);
        expect(formatReturnTime(new Date('2026-12-17T08:00:00').toISOString(), now)).toMatch(/^besok 08[.:]00$/);
    });
});
