import { useState } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { hasOpenOverlay, useEscapeLayer } from '../escapeLayers';
import { InspectorDrawer } from '@/features/ticket-board/components/ticket-detail/InspectorRailStrip';
import { HeaderPinPopover } from '@/features/ticket-board/components/ticket-detail/HeaderPinButton';

afterEach(() => {
    cleanup();
    document.body.innerHTML = '';
});

const Layer = ({ onClose }: { onClose: () => void }) => {
    useEscapeLayer(true, onClose);
    return <span>layer</span>;
};

describe('escapeLayers', () => {
    it('detects open overlays', () => {
        expect(hasOpenOverlay()).toBe(false);
        document.body.insertAdjacentHTML('beforeend', '<div role="alertdialog"></div>');
        expect(hasOpenOverlay()).toBe(true);
    });

    it('closes one layer per Escape and stops propagation', () => {
        const onClose = vi.fn();
        const page = vi.fn();
        window.addEventListener('keydown', page);
        render(<Layer onClose={onClose} />);
        fireEvent.keyDown(document.body, { key: 'Escape' });
        expect(onClose).toHaveBeenCalledTimes(1);
        expect(page).not.toHaveBeenCalled();
        window.removeEventListener('keydown', page);
    });

    it('ignores Escape while a dialog is open above', () => {
        const onClose = vi.fn();
        render(<Layer onClose={onClose} />);
        document.body.insertAdjacentHTML('beforeend', '<div role="dialog"></div>');
        fireEvent.keyDown(document.body, { key: 'Escape' });
        expect(onClose).not.toHaveBeenCalled();
    });

    it('InspectorDrawer closes on Escape but not under a dialog', () => {
        const onClose = vi.fn();
        render(<InspectorDrawer isOpen activeSection={null} onClose={onClose}><p>x</p></InspectorDrawer>);
        fireEvent.keyDown(document.body, { key: 'Escape' });
        expect(onClose).toHaveBeenCalledTimes(1);
        document.body.insertAdjacentHTML('beforeend', '<div role="dialog"></div>');
        fireEvent.keyDown(document.body, { key: 'Escape' });
        expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('HeaderPinPopover closes on Escape without leaking it', () => {
        const Host = () => {
            const [open, setOpen] = useState(true);
            return <HeaderPinPopover open={open} requesterName="A" createdAt="2026-01-01T00:00:00Z" onClose={() => setOpen(false)} />;
        };
        const page = vi.fn();
        window.addEventListener('keydown', page);
        render(<Host />);
        expect(screen.getByTestId('header-pin-popover')).toBeInTheDocument();
        fireEvent.keyDown(document.body, { key: 'Escape' });
        expect(screen.queryByTestId('header-pin-popover')).toBeNull();
        expect(page).not.toHaveBeenCalled();
        window.removeEventListener('keydown', page);
    });
});
