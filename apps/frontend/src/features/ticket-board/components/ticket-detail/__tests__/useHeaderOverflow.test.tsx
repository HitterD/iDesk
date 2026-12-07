import React, { useRef } from 'react';
import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { MAX_OVERFLOW_LEVEL, pickOverflowLevel, useHeaderOverflow } from '../useHeaderOverflow';

describe('pickOverflowLevel', () => {
    it('berhenti di level pertama yang muat, mulai dari 0', () => {
        const applied: number[] = [];
        const level = pickOverflowLevel((l) => applied.push(l), () => applied[applied.length - 1] < 3);
        expect(level).toBe(3);
        expect(applied).toEqual([0, 1, 2, 3]);
    });

    it('level 0 bila langsung muat', () => {
        expect(pickOverflowLevel(() => undefined, () => false)).toBe(0);
    });

    it('mentok di level maksimum bila tidak pernah muat', () => {
        expect(pickOverflowLevel(() => undefined, () => true)).toBe(MAX_OVERFLOW_LEVEL);
    });
});

const Probe: React.FC<{ scrollWidth: number; clientWidth: number }> = ({ scrollWidth, clientWidth }) => {
    const headerRef = useRef<HTMLElement>(null);
    const rowRef = useRef<HTMLDivElement>(null);
    useHeaderOverflow(headerRef, rowRef);
    return (
        <header ref={headerRef} data-testid="h">
            <div ref={(el) => {
                (rowRef as React.MutableRefObject<HTMLDivElement | null>).current = el;
                if (el) {
                    Object.defineProperty(el, 'scrollWidth', { configurable: true, get: () => scrollWidth });
                    Object.defineProperty(el, 'clientWidth', { configurable: true, get: () => clientWidth });
                }
            }} />
        </header>
    );
};

describe('useHeaderOverflow', () => {
    it('data-ovf 0 saat baris muat', () => {
        const { getByTestId } = render(<Probe scrollWidth={500} clientWidth={600} />);
        expect(getByTestId('h').getAttribute('data-ovf')).toBe('0');
    });

    it('data-ovf naik sampai maksimum saat baris selalu meluap', () => {
        const { getByTestId } = render(<Probe scrollWidth={900} clientWidth={600} />);
        expect(getByTestId('h').getAttribute('data-ovf')).toBe(String(MAX_OVERFLOW_LEVEL));
    });
});
