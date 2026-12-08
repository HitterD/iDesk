import { act, cleanup, fireEvent, render, screen, waitForElementToBeRemoved } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { hasOpenOverlay } from '../escapeLayers';
import { BentoTopbar } from '@/components/layout/BentoTopbar';
import { ActionCommandCenter } from '@/components/notifications/ActionCommandCenter';
import { KeyboardShortcutsHelp } from '@/hooks/useKeyboardShortcuts';
import { ReassignConfirmDialog } from '@/features/ticket-board/components/ReassignConfirmDialog';
import { PDFPreviewModal } from '@/features/reports/components/PDFPreviewModal';
import { ChatComposer } from '@/features/ticket-board/components/ticket-detail/ChatComposer';
import { SlashCommandAutocomplete } from '@/components/ui/CannedResponses';

vi.mock('@/lib/api', () => ({
    default: {
        get: vi.fn(() => Promise.resolve({ data: { tickets: [], users: [], articles: [], totalCount: 0, timing: 1 } })),
    },
}));
vi.mock('@/stores/useAuth', () => ({
    useAuth: () => ({ user: { id: 'u1', fullName: 'Agent', role: 'AGENT' } }),
}));
vi.mock('@/features/notifications/hooks/useActionItems', () => ({
    useActionItems: () => ({ items: [], activeItems: [], counts: { critical: 0, high: 0, normal: 0, total: 0 }, isLoading: false, refetch: vi.fn() }),
}));
vi.mock('@/features/ticket-board/hooks/useSavedReplies', () => ({
    useSavedReplies: () => ({ data: [{ id: 'r1', title: 'Salam', content: 'Halo', shortcut: 'hi', category: 'General' }] }),
}));
vi.mock('@/hooks/useMediaQuery', () => ({ useMediaQuery: () => false }));
vi.mock('@/components/notifications/NotificationPopover', () => ({ NotificationPopover: () => null }));
vi.mock('@/components/ui/ThemeToggle', () => ({ ThemeToggle: () => null }));
vi.mock('@/features/reports/components/SignoffEditor', () => ({ SignoffEditor: () => null }));

/** A page-level Esc listener (the "back to list" handler) that must never see a consumed key. */
const pageEsc = vi.fn();
const press = (target: Element | Document = document.body) => {
    const e = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    act(() => {
        target.dispatchEvent(e);
    });
    return e;
};

const client = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });

afterEach(() => {
    cleanup();
    pageEsc.mockClear();
    window.removeEventListener('keydown', pageEsc);
    document.body.innerHTML = '';
});

const watchPage = () => window.addEventListener('keydown', pageEsc);

describe('Esc is consumed by the topmost layer', () => {
    it('BentoTopbar: Esc in the search box only blurs it', () => {
        watchPage();
        render(
            <QueryClientProvider client={client()}>
                <MemoryRouter><BentoTopbar /></MemoryRouter>
            </QueryClientProvider>,
        );
        const input = screen.getByLabelText('Cari tiket, artikel, atau menu');
        input.focus();
        const e = press(input);
        expect(e.defaultPrevented).toBe(true);
        expect(document.activeElement).not.toBe(input);
        expect(pageEsc).not.toHaveBeenCalled();
    });

    it('ReassignConfirmDialog is detected as a dialog and closes alone (not while loading)', () => {
        watchPage();
        const onClose = vi.fn();
        const ticket = { id: 't', ticketNumber: '1', title: 'x', assignedTo: { id: 'a', fullName: 'A' } };
        const { rerender } = render(
            <ReassignConfirmDialog isOpen onClose={onClose} ticket={ticket} targetAgent={{ id: 'b', fullName: 'B' }} onConfirm={vi.fn()} />,
        );
        expect(screen.getByRole('dialog')).toBeInTheDocument();
        press();
        expect(onClose).toHaveBeenCalledTimes(1);
        expect(pageEsc).not.toHaveBeenCalled();
        rerender(
            <ReassignConfirmDialog isOpen isLoading onClose={onClose} ticket={ticket} targetAgent={{ id: 'b', fullName: 'B' }} onConfirm={vi.fn()} />,
        );
        press();
        expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('KeyboardShortcutsHelp is a dialog that closes on Esc without leaking', () => {
        watchPage();
        const onClose = vi.fn();
        render(<KeyboardShortcutsHelp isOpen onClose={onClose} />);
        expect(screen.getByRole('dialog', { name: 'Keyboard Shortcuts' })).toBeInTheDocument();
        press();
        expect(onClose).toHaveBeenCalledTimes(1);
        expect(pageEsc).not.toHaveBeenCalled();
    });

    it('ActionCommandCenter panel is a dialog and Esc closes only it', async () => {
        watchPage();
        render(
            <QueryClientProvider client={client()}>
                <MemoryRouter><ActionCommandCenter /></MemoryRouter>
            </QueryClientProvider>,
        );
        fireEvent.click(screen.getAllByRole('button')[0]);
        expect(screen.getByRole('dialog', { name: 'Pusat tindakan' })).toBeInTheDocument();
        press();
        // The panel animates out before it unmounts.
        await waitForElementToBeRemoved(() => screen.queryByRole('dialog', { name: 'Pusat tindakan' }));
        expect(pageEsc).not.toHaveBeenCalled();
    });

    it('PDFPreviewModal is a dialog; Esc closes it without leaking', () => {
        watchPage();
        const onClose = vi.fn();
        render(<PDFPreviewModal isOpen onClose={onClose} pdfUrl="/reports/x.pdf" filename="x.pdf" title="X" />);
        expect(screen.getByRole('dialog', { name: 'Pratinjau PDF' })).toBeInTheDocument();
        press();
        expect(onClose).toHaveBeenCalledTimes(1);
        expect(pageEsc).not.toHaveBeenCalled();
    });

    it('ChatComposer: Esc closes the + menu first and keeps the composer', () => {
        watchPage();
        const inputRef = { current: null } as React.RefObject<HTMLTextAreaElement | null>;
        render(
            <QueryClientProvider client={client()}>
                <MemoryRouter>
                    <ChatComposer
                        inputRef={inputRef}
                        isStaff
                        canAddInternalNote
                        showCannedResponses={false}
                        ticketVariables={{} as never}
                        replyTo={null}
                        onCancelReply={vi.fn()}
                        onSend={vi.fn(() => Promise.resolve())}
                        onSendSticker={vi.fn()}
                    />
                </MemoryRouter>
            </QueryClientProvider>,
        );
        fireEvent.click(screen.getByRole('button', { name: 'Lampiran & sticker' }));
        expect(screen.getByRole('menu')).toBeInTheDocument();
        press();
        expect(screen.queryByRole('menu')).toBeNull();
        expect(pageEsc).not.toHaveBeenCalled();
    });

    it('SlashCommandAutocomplete is a listbox and consumes Esc before layers behind it', () => {
        const onClose = vi.fn();
        const earlier = vi.fn();
        window.addEventListener('keydown', earlier);
        render(<SlashCommandAutocomplete query="/" isOpen onClose={onClose} onSelect={vi.fn()} variables={{} as never} />);
        expect(screen.getByRole('listbox', { name: 'Balasan cepat' })).toBeInTheDocument();
        expect(hasOpenOverlay()).toBe(true);
        press();
        expect(onClose).toHaveBeenCalledTimes(1);
        expect(earlier).not.toHaveBeenCalled();
        window.removeEventListener('keydown', earlier);
    });
});
