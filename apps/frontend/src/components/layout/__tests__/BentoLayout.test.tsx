import { render, cleanup, fireEvent, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import { clearListScrollMemory } from '@/lib/listScrollMemory';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BentoLayout } from '../BentoLayout';

vi.mock('../BentoSidebar', () => ({ BentoSidebar: () => <nav data-testid="sidebar" /> }));
vi.mock('../SidebarNavigation', () => ({ ShellBrand: () => <div data-testid="brand" /> }));
vi.mock('../BentoTopbar', () => ({ BentoTopbar: () => <header data-testid="topbar" /> }));
vi.mock('../MobileBottomNav', () => ({ MobileBottomNav: () => <nav data-testid="bottom-nav" /> }));
vi.mock('@/hooks/useKeyboardShortcuts', () => ({
    useKeyboardShortcuts: () => ({ helpOpen: false, setHelpOpen: vi.fn() }),
    KeyboardShortcutsHelp: () => null,
}));
vi.mock('@/components/ui/CommandPalette', () => ({
    CommandPalette: () => null,
    useCommandPalette: () => ({ isOpen: false, close: vi.fn() }),
}));
vi.mock('@/components/notifications/InAppNotificationToast', () => ({ InAppNotificationToast: () => null }));
vi.mock('@/components/notifications/CriticalNotificationBanner', () => ({ CriticalNotificationBanner: () => null }));
vi.mock('@/features/csi/components/CsiStartupPopup', () => ({ CsiStartupPopup: () => null }));
vi.mock('@/stores/useAuth', () => ({
    useAuth: () => ({ user: { id: 'u1', role: 'ADMIN', fullName: 'Admin' } }),
}));

afterEach(cleanup);

describe('BentoLayout', () => {
    it('locks the shell and main sheet with overflow-clip and h-dvh and resets window scroll on mount', () => {
        const scrollToSpy = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
        const { container } = render(
            <MemoryRouter initialEntries={['/csi/admin/ict']}>
                <Routes>
                    <Route element={<BentoLayout />}>
                        <Route path="*" element={<div data-testid="outlet">Content</div>} />
                    </Route>
                </Routes>
            </MemoryRouter>,
        );

        const shell = container.querySelector('.idesk-shell');
        const sheet = container.querySelector('.idesk-sheet');
        expect(shell).toHaveClass('h-dvh', 'overflow-clip');
        expect(sheet).toHaveClass('overflow-clip');
        expect(screen.getByTestId('topbar').parentElement).toHaveClass('relative', 'z-50');
        expect(scrollToSpy).toHaveBeenCalledWith({ top: 0, left: 0, behavior: 'instant' });
        scrollToSpy.mockRestore();
    });

    describe('ticket list scroll restoration', () => {
        const Nav = () => {
            const navigate = useNavigate();
            return (
                <>
                    <button onClick={() => navigate('/tickets/1', { state: { from: '/tickets/list?status=OPEN' } })}>open</button>
                    <button onClick={() => navigate('/tickets/list?status=OPEN', { state: { restoreScroll: true } })}>back</button>
                    <button onClick={() => navigate('/tickets/list?status=OPEN')}>fresh</button>
                </>
            );
        };
        const setup = () => {
            const scrollTo = vi.fn();
            Object.defineProperty(HTMLElement.prototype, 'scrollTo', { configurable: true, value: scrollTo });
            const utils = render(
                <MemoryRouter initialEntries={['/tickets/list?status=OPEN']}>
                    <Routes>
                        <Route element={<BentoLayout />}>
                            <Route path="*" element={<Nav />} />
                        </Route>
                    </Routes>
                </MemoryRouter>,
            );
            const main = utils.container.querySelector('main') as HTMLElement;
            Object.defineProperty(main, 'scrollTop', { configurable: true, writable: true, value: 0 });
            return { scrollTo, main };
        };

        afterEach(() => {
            clearListScrollMemory();
            delete (HTMLElement.prototype as { scrollTo?: unknown }).scrollTo;
        });

        it('restores the remembered position when returning with restoreScroll', () => {
            const { scrollTo, main } = setup();
            main.scrollTop = 640;
            fireEvent.scroll(main);
            fireEvent.click(screen.getByText('open'));
            scrollTo.mockClear();
            fireEvent.click(screen.getByText('back'));
            expect(scrollTo).toHaveBeenLastCalledWith({ top: 640, behavior: 'instant' });
        });

        it('starts at the top on an ordinary navigation to the list', () => {
            const { scrollTo, main } = setup();
            main.scrollTop = 640;
            fireEvent.scroll(main);
            fireEvent.click(screen.getByText('open'));
            scrollTo.mockClear();
            fireEvent.click(screen.getByText('fresh'));
            expect(scrollTo).toHaveBeenLastCalledWith({ top: 0, behavior: 'instant' });
        });
    });
});

describe('Christmas theme (1–31 Dec)', () => {
    const stubCanvas = () => {
        vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
        vi.stubGlobal('requestAnimationFrame', vi.fn());
        vi.stubGlobal('cancelAnimationFrame', vi.fn());
    };
    afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

    const renderShell = (path = '/tickets/list') => render(
        <MemoryRouter initialEntries={[path]}>
            <Routes><Route element={<BentoLayout />}><Route path="*" element={<div>List</div>} /></Route></Routes>
        </MemoryRouter>,
    );

    it('snows over the ICT shell and caps the sheet in December, without taking clicks', () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(new Date(2026, 11, 10, 8, 12));
        stubCanvas();
        const { container } = renderShell();
        expect(screen.getByTestId('xmas-snow')).toHaveAttribute('aria-hidden', 'true');
        expect(container.querySelector('.xm-sheet-cap')).toHaveAttribute('aria-hidden', 'true');
    });

    it.each(['/notifications', '/workloads', '/manager/workloads'])('keeps %s calm: no falling snow or sheet cap', (path) => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(new Date(2026, 11, 10, 8, 12));
        stubCanvas();
        const { container } = renderShell(path);
        expect(screen.queryByTestId('xmas-snow')).not.toBeInTheDocument();
        expect(container.querySelector('.xm-sheet-cap')).toBeNull();
    });

    it('still snows on the notification history page', () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(new Date(2026, 11, 10, 8, 12));
        stubCanvas();
        renderShell('/notifications/history');
        expect(screen.getByTestId('xmas-snow')).toBeInTheDocument();
    });

    it('renders no decoration on 1 January', () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(new Date(2027, 0, 1, 0, 0, 0));
        const { container } = renderShell();
        expect(screen.queryByTestId('xmas-snow')).not.toBeInTheDocument();
        expect(container.querySelector('.xm-sheet-cap')).toBeNull();
    });
});
