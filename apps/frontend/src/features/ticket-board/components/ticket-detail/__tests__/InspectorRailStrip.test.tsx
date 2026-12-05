import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { InspectorDrawer, InspectorStrip } from '../InspectorRailStrip';
import { useInspectorDrawerState } from '../../../hooks/useTicketViewport';

describe('useInspectorDrawerState & InspectorRailStrip', () => {
    beforeEach(() => {
        localStorage.clear();
    });
    afterEach(cleanup);

    it('defaults to closed and persists open/closed status per user in localStorage', () => {
        const { result, rerender, unmount } = renderHook(
            ({ userId }) => useInspectorDrawerState(userId),
            { initialProps: { userId: 'user-a' } },
        );
        expect(result.current.isDrawerOpen).toBe(false);

        act(() => result.current.toggleDrawer());
        expect(result.current.isDrawerOpen).toBe(true);
        expect(localStorage.getItem('idesk:inspector-drawer:user-a')).toBe('open');

        // Switching to another user loads their own preference (defaults to closed).
        rerender({ userId: 'user-b' });
        expect(result.current.isDrawerOpen).toBe(false);

        act(() => result.current.setDrawerOpen(true));
        expect(localStorage.getItem('idesk:inspector-drawer:user-b')).toBe('open');

        act(() => result.current.setDrawerOpen(false));
        expect(localStorage.getItem('idesk:inspector-drawer:user-b')).toBe('closed');

        // Remounting user-a restores their saved 'open' state from localStorage.
        unmount();
        const remounted = renderHook(() => useInspectorDrawerState('user-a'));
        expect(remounted.result.current.isDrawerOpen).toBe(true);
    });

    it('renders request strip items (Progres, Akses/Barang, Dokumen) and opens/closes the overlay drawer', () => {
        const onSelect = vi.fn();
        const onClose = vi.fn();
        const { rerender } = render(
            <div>
                <InspectorStrip
                    isRequestTicket
                    requestKind="EFORM"
                    isOpen={false}
                    activeSection={null}
                    onSelectSection={onSelect}
                />
                <InspectorDrawer isOpen={false} activeSection={null} onClose={onClose}>
                    <div>Isi panel</div>
                </InspectorDrawer>
            </div>,
        );

        expect(screen.getByRole('button', { name: 'Progres' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Akses' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Dokumen' })).toBeInTheDocument();
        expect(screen.queryByTestId('inspector-drawer')).not.toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: 'Akses' }));
        expect(onSelect).toHaveBeenCalledWith('data');

        rerender(
            <div>
                <InspectorStrip
                    isRequestTicket
                    requestKind="HARDWARE"
                    isOpen
                    activeSection="data"
                    onSelectSection={onSelect}
                />
                <InspectorDrawer isOpen activeSection="data" onClose={onClose}>
                    <section aria-label="Barang">Barang diminta</section>
                </InspectorDrawer>
            </div>,
        );

        expect(screen.getByRole('button', { name: 'Barang' })).toHaveClass('is-on');
        expect(screen.getByTestId('inspector-drawer')).toBeInTheDocument();
        expect(screen.getByText('Barang diminta')).toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: 'Tutup info tiket' }));
        expect(onClose).toHaveBeenCalledTimes(1);

        fireEvent.keyDown(window, { key: 'Escape' });
        expect(onClose).toHaveBeenCalledTimes(2);
    });

    it('renders Properti and Pelapor on the strip for ordinary tickets', () => {
        render(
            <InspectorStrip
                isRequestTicket={false}
                isOpen={false}
                activeSection={null}
                onSelectSection={vi.fn()}
            />,
        );
        expect(screen.getByRole('button', { name: 'Properti' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Pelapor' })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Dokumen' })).not.toBeInTheDocument();
    });
});
