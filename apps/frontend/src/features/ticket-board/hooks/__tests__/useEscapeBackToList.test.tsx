import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';
import { useEscapeBackToList } from '../useEscapeBackToList';

const Detail = () => {
    useEscapeBackToList(null);
    return (
        <>
            <input aria-label="plain" />
            <textarea aria-label="composer" data-esc-passthrough="" />
        </>
    );
};

const Where = () => {
    const l = useLocation();
    return <p data-testid="where">{l.pathname}{l.search}|{JSON.stringify(l.state)}</p>;
};

const renderAt = (entry: string | { pathname: string; state: unknown }) =>
    render(
        <MemoryRouter initialEntries={[entry]}>
            <Where />
            <Routes>
                <Route path="/tickets/:id" element={<Detail />} />
                <Route path="*" element={null} />
            </Routes>
        </MemoryRouter>,
    );

afterEach(() => {
    cleanup();
    document.body.innerHTML = '';
});

describe('useEscapeBackToList', () => {
    it('goes back to location.state.from with scroll restore', () => {
        renderAt({ pathname: '/tickets/1', state: { from: '/tickets/list?status=OPEN' } });
        fireEvent.keyDown(document.body, { key: 'Escape' });
        expect(screen.getByTestId('where').textContent).toBe('/tickets/list?status=OPEN|{"restoreScroll":true}');
    });

    it('falls back to the ticket list', () => {
        renderAt('/tickets/1');
        fireEvent.keyDown(document.body, { key: 'Escape' });
        expect(screen.getByTestId('where').textContent).toContain('/tickets/list');
    });

    it('does not leave after a layer used the key or while a dialog is open', () => {
        renderAt('/tickets/1');
        const used = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true, bubbles: true });
        used.preventDefault();
        document.body.dispatchEvent(used);
        document.body.insertAdjacentHTML('beforeend', '<div role="dialog"></div>');
        fireEvent.keyDown(document.body, { key: 'Escape' });
        expect(screen.getByTestId('where').textContent).toContain('/tickets/1');
    });

    it('lets a plain field blur first but an empty composer pass through', () => {
        renderAt('/tickets/1');
        screen.getByLabelText('plain').focus();
        fireEvent.keyDown(screen.getByLabelText('plain'), { key: 'Escape' });
        expect(screen.getByTestId('where').textContent).toContain('/tickets/1');
        screen.getByLabelText('composer').focus();
        fireEvent.keyDown(screen.getByLabelText('composer'), { key: 'Escape' });
        expect(screen.getByTestId('where').textContent).toContain('/tickets/list');
    });
});
