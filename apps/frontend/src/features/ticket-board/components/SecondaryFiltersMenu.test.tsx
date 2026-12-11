import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SecondaryFiltersMenu } from './SecondaryFiltersMenu';

const filters = { search: 'printer' };
const exportData = [{
    id: '1', ticketNumber: 'T-1', title: 'Printer', site: 'Test', status: 'OPEN',
    priority: 'LOW', category: 'Hardware', requester: 'Test user', assignedTo: '', createdAt: '2026-12-01',
}];

function setup() {
    const user = userEvent.setup();
    const onApplySavedFilter = vi.fn();
    render(<SecondaryFiltersMenu currentFilters={filters} onApplySavedFilter={onApplySavedFilter}
        exportData={exportData} onRefresh={vi.fn()} hasActiveFilters onClearFilters={vi.fn()} />);
    const trigger = screen.getByRole('button', { name: 'Lainnya' });
    return { user, trigger, onApplySavedFilter };
}

afterEach(() => localStorage.removeItem('ticket-saved-filters'));

describe('SecondaryFiltersMenu', () => {
    it('opens Save Current View after closing the menus and returns focus after saving', async () => {
        const { user, trigger } = setup();
        await user.click(trigger);
        const saved = screen.getByRole('menuitem', { name: 'Saved Views' });
        saved.focus();
        await user.keyboard('{ArrowRight}');
        const save = await screen.findByRole('menuitem', { name: 'Save current view' });
        await waitFor(() => expect(save).toHaveFocus());
        await user.keyboard('{Enter}');

        const dialog = await screen.findByRole('dialog', { name: 'Save Current View' });
        expect(trigger).toHaveAttribute('aria-expanded', 'false');
        expect(screen.queryByRole('menu')).not.toBeInTheDocument();
        const name = within(dialog).getByRole('textbox');
        expect(name).toHaveFocus();
        await user.type(name, 'Printer only{Enter}');
        await waitFor(() => expect(trigger).toHaveFocus());
        expect(dialog).not.toBeInTheDocument();
        expect(JSON.parse(localStorage.getItem('ticket-saved-filters') ?? '[]')).toEqual([
            expect.objectContaining({ name: 'Printer only', filters }),
        ]);
    });

    it('opens the export submenu with arrows and moves focus between formats', async () => {
        const { user, trigger } = setup();
        trigger.focus();
        await user.keyboard('{Enter}');
        const exportItem = screen.getByRole('menuitem', { name: 'Export data' });
        await user.keyboard('{ArrowDown}');
        expect(exportItem).toHaveFocus();
        await user.keyboard('{ArrowRight}');
        const csv = await screen.findByRole('menuitem', { name: /Export as CSV/ });
        await waitFor(() => expect(csv).toHaveFocus());
        await user.keyboard('{ArrowDown}');
        expect(screen.getByRole('menuitem', { name: /Export as JSON/ })).toHaveFocus();
        await user.keyboard('{ArrowLeft}');
        expect(exportItem).toHaveFocus();
    });

    it('keeps the applied view visible when the menu reopens', async () => {
        localStorage.setItem('ticket-saved-filters', JSON.stringify([{ id: '1', name: 'Printer only', filters }]));
        const { user, trigger, onApplySavedFilter } = setup();
        await user.click(trigger);
        screen.getByRole('menuitem', { name: 'Saved Views' }).focus();
        await user.keyboard('{ArrowRight}');
        const savedView = await screen.findByRole('menuitem', { name: 'Printer only' });
        await waitFor(() => expect(savedView).toHaveFocus());
        await user.keyboard('{Enter}');
        expect(onApplySavedFilter).toHaveBeenCalledWith(filters);
        await waitFor(() => expect(trigger).toHaveFocus());
        await user.click(trigger);
        expect(screen.getByRole('menuitem', { name: 'Printer only' })).toBeInTheDocument();
    });
});
