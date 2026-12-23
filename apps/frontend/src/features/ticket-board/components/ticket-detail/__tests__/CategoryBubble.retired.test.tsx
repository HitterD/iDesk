import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { CategoryBubble } from '../TicketPropertyRows';

/** The backend no longer offers these, but tickets filed before keep them. */
describe('CategoryBubble with a retired category', () => {
    const categories = [{ id: 'c-1', value: 'Technical Issue' }];

    it.each(['Billing', 'General Inquiry'])('still shows %s on an old ticket without offering it', async (value) => {
        const onChange = vi.fn();
        render(<CategoryBubble value={value} categories={categories} locked={false} onChange={onChange} />);

        const trigger = screen.getByRole('button', { name: `Kategori: ${value}` });
        expect(trigger).toHaveTextContent(value);
        await userEvent.click(trigger);
        expect(await screen.findByRole('option', { name: 'Technical Issue' })).toBeInTheDocument();
        expect(screen.queryByRole('option', { name: value })).not.toBeInTheDocument();
        expect(onChange).not.toHaveBeenCalled();
    });

    it('shows it on a locked ticket', () => {
        render(<CategoryBubble value="Billing" categories={categories} locked onChange={vi.fn()} />);
        expect(screen.getByText('Billing')).toBeInTheDocument();
    });
});
