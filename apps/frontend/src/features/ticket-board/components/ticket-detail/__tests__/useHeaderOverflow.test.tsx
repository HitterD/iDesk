import React, { useRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, render } from '@testing-library/react';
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

interface ProbeProps {
    scrollWidth: number;
    clientWidth: number;
    label?: string;
    headerClass?: string;
    unrelatedTick?: number;
    onMeasureRead?: () => void;
}

const Probe: React.FC<ProbeProps> = ({ scrollWidth, clientWidth, label = 'Judul', headerClass = 'ah', onMeasureRead }) => {
    const headerRef = useRef<HTMLElement>(null);
    const rowRef = useRef<HTMLDivElement>(null);
    useHeaderOverflow(headerRef, rowRef);
    return (
        <header ref={headerRef} data-testid="h" className={headerClass}>
            <div
                ref={(el) => {
                    (rowRef as React.MutableRefObject<HTMLDivElement | null>).current = el;
                    if (el) {
                        Object.defineProperty(el, 'scrollWidth', {
                            configurable: true,
                            get: () => {
                                onMeasureRead?.();
                                return scrollWidth;
                            },
                        });
                        Object.defineProperty(el, 'clientWidth', { configurable: true, get: () => clientWidth });
                    }
                }}
            >
                <span>{label}</span>
            </div>
        </header>
    );
};

describe('useHeaderOverflow', () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('data-ovf 0 saat baris muat', () => {
        const { getByTestId } = render(<Probe scrollWidth={500} clientWidth={600} />);
        expect(getByTestId('h').getAttribute('data-ovf')).toBe('0');
    });

    it('data-ovf naik sampai maksimum saat baris selalu meluap', () => {
        const { getByTestId } = render(<Probe scrollWidth={900} clientWidth={600} />);
        expect(getByTestId('h').getAttribute('data-ovf')).toBe(String(MAX_OVERFLOW_LEVEL));
    });

    it('tidak memicu reflow saat render ulang tanpa perubahan konten atau ukuran', () => {
        const onMeasureRead = vi.fn();
        const { rerender } = render(<Probe scrollWidth={500} clientWidth={600} unrelatedTick={1} onMeasureRead={onMeasureRead} />);
        expect(onMeasureRead).toHaveBeenCalledTimes(1);

        onMeasureRead.mockClear();
        rerender(<Probe scrollWidth={500} clientWidth={600} unrelatedTick={2} onMeasureRead={onMeasureRead} />);
        expect(onMeasureRead).not.toHaveBeenCalled();
    });

    it('mengukur ulang saat konten baris atau kelas header berubah', async () => {
        const { getByTestId, rerender } = render(<Probe scrollWidth={500} clientWidth={600} label="Pendek" />);
        expect(getByTestId('h').getAttribute('data-ovf')).toBe('0');

        rerender(<Probe scrollWidth={900} clientWidth={600} label="Judul sangat panjang" />);
        await act(async () => {
            await Promise.resolve();
        });
        expect(getByTestId('h').getAttribute('data-ovf')).toBe(String(MAX_OVERFLOW_LEVEL));

        rerender(<Probe scrollWidth={500} clientWidth={600} label="Judul sangat panjang" headerClass="ah is-compact" />);
        await act(async () => {
            await Promise.resolve();
        });
        expect(getByTestId('h').getAttribute('data-ovf')).toBe('0');
    });

    it('membersihkan ResizeObserver dan MutationObserver saat unmount', () => {
        const resizeDisconnect = vi.fn();
        const mutationDisconnect = vi.fn();
        const OrigResize = globalThis.ResizeObserver;
        const OrigMutation = globalThis.MutationObserver;

        globalThis.ResizeObserver = class {
            observe() {}
            unobserve() {}
            disconnect = resizeDisconnect;
        } as unknown as typeof ResizeObserver;
        globalThis.MutationObserver = class {
            observe() {}
            disconnect = mutationDisconnect;
            takeRecords() { return []; }
        } as unknown as typeof MutationObserver;

        try {
            const { unmount } = render(<Probe scrollWidth={500} clientWidth={600} />);
            unmount();
            expect(resizeDisconnect).toHaveBeenCalledTimes(1);
            expect(mutationDisconnect).toHaveBeenCalledTimes(1);
        } finally {
            globalThis.ResizeObserver = OrigResize;
            globalThis.MutationObserver = OrigMutation;
        }
    });
});
