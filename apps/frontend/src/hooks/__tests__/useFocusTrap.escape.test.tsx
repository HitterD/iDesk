import { useRef } from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useFocusTrap } from '../useFocusTrap';

const Trap = ({ onEscape }: { onEscape: () => void }) => {
    const ref = useRef<HTMLDivElement>(null);
    useFocusTrap(ref, { onEscape });
    return <div ref={ref} role="dialog"><button>ok</button></div>;
};

afterEach(cleanup);

describe('useFocusTrap Escape', () => {
    it('consumes Escape so layers below do not also close', () => {
        const below = vi.fn();
        const onEscape = vi.fn();
        window.addEventListener('keydown', below);
        render(<Trap onEscape={onEscape} />);
        const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
        screen.getByText('ok').dispatchEvent(event);
        expect(onEscape).toHaveBeenCalledTimes(1);
        expect(event.defaultPrevented).toBe(true);
        expect(below).not.toHaveBeenCalled();
        window.removeEventListener('keydown', below);
    });
});
