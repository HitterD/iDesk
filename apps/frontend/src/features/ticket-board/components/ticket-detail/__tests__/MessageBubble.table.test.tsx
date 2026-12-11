import { render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { MessageBubble } from '../MessageBubble';

vi.mock('@/stores/useAuth', () => {
    const auth = { user: null };
    return { useAuth: (select?: (s: typeof auth) => unknown) => (select ? select(auth) : auth) };
});

const base = {
    id: 'm1', senderId: 'agent', createdAt: '2026-12-08T03:00:00Z', isInternal: false, attachments: [],
    sender: { id: 'agent', fullName: 'Agen Satu', role: 'AGENT' }, mentions: [],
};
const renderBubble = (content: string) => render(<MessageBubble
    message={{ ...base, content } as never} isOwn={false} isOutgoing={false} isSticker={false} isGroupStart isGroupEnd isHighlighted={false}
    reactions={[]} onAddReaction={() => {}} onRemoveReaction={() => {}} onReply={() => {}}
    onQuoteClick={() => {}} onImageClick={() => {}} onPdfClick={() => {}} />);

describe('MessageBubble tables', () => {
    it('renders a shared GFM table as a sheet inside a wider bubble', () => {
        renderBubble('Solusi:\n\n| PC | Status |\n| --- | --- |\n| RMW-014 | OK |');
        const table = screen.getByRole('table');
        expect(within(table).getByRole('columnheader', { name: 'Status' })).toBeInTheDocument();
        expect(within(table).getByText('RMW-014')).toBeInTheDocument();
        expect(screen.getByText('Solusi:')).toBeInTheDocument();
        expect(table.closest('[data-message-id]')).toHaveClass('has-table');
    });

    it('keeps ordinary messages with pipes as plain text', () => {
        renderBubble('pilih A | B');
        expect(screen.queryByRole('table')).not.toBeInTheDocument();
        expect(screen.getByText('pilih A | B')).toBeInTheDocument();
    });

    it('renders a format line whose table is malformed as plain text, not as raw markup', () => {
        // Table + format line pasted before a table edit broke the divider: the line is still markup.
        renderBubble('| A | B |\n| --- |\n| 1 | 2 |\n<!--idesk-sheet {"v":1,"s":[{"b":1}],"r":["1,0",""],"m":[]}-->');
        expect(screen.queryByRole('table')).not.toBeInTheDocument();
        expect(document.querySelector('.chat-bubble')!.textContent).not.toContain('idesk-sheet');
    });

    it('never interprets table cells as HTML', () => {
        renderBubble('| A |\n| --- |\n| <img src=x onerror=alert(1)> |');
        expect(document.querySelector('img[src="x"]')).toBeNull();
        expect(screen.getByText('<img src=x onerror=alert(1)>')).toBeInTheDocument();
    });
});
