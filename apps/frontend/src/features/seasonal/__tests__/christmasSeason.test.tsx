import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, render } from '@testing-library/react';
import { isChristmasSeason, XMAS_CLASS } from '../christmasSeason';
import { SEASON_CHECK_MS, useChristmasSeason } from '../useChristmasSeason';

const local = (y: number, m: number, d: number, h = 0, min = 0, s = 0) => new Date(y, m - 1, d, h, min, s);

describe('isChristmasSeason (1–31 Dec, local time)', () => {
    it.each([
        ['30 Nov 23:59:59', local(2026, 11, 30, 23, 59, 59), false],
        ['1 Dec 00:00:00', local(2026, 12, 1, 0, 0, 0), true],
        ['10 Dec 08:12', local(2026, 12, 10, 8, 12), true],
        ['31 Dec 23:59:59', local(2026, 12, 31, 23, 59, 59), true],
        ['1 Jan 00:00:00', local(2027, 1, 1, 0, 0, 0), false],
        ['15 Jun', local(2027, 6, 15), false],
    ])('%s → %s', (_label, date, expected) => {
        expect(isChristmasSeason(date)).toBe(expected);
    });
});

function Probe() {
    return <span data-on={String(useChristmasSeason())} />;
}

const hasClass = () => document.documentElement.classList.contains(XMAS_CLASS);

describe('useChristmasSeason', () => {
    afterEach(() => {
        vi.useRealTimers();
        document.documentElement.classList.remove(XMAS_CLASS);
    });

    it('adds theme-xmas on <html> in December and removes it on unmount', () => {
        vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
        vi.setSystemTime(local(2026, 12, 10, 8, 12));
        const { container, unmount } = render(<Probe />);
        expect(hasClass()).toBe(true);
        expect(container.querySelector('span')?.dataset.on).toBe('true');
        unmount();
        expect(hasClass()).toBe(false);
    });

    it('stays off on 1 January', () => {
        vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
        vi.setSystemTime(local(2027, 1, 1, 0, 0, 0));
        const { container } = render(<Probe />);
        expect(hasClass()).toBe(false);
        expect(container.querySelector('span')?.dataset.on).toBe('false');
    });

    it('turns on after midnight of 1 Dec and off after midnight of 1 Jan with the hourly check', () => {
        vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
        vi.setSystemTime(local(2026, 11, 30, 23, 30));
        const { container } = render(<Probe />);
        expect(hasClass()).toBe(false);

        act(() => { vi.advanceTimersByTime(SEASON_CHECK_MS); });
        expect(hasClass()).toBe(true);
        expect(container.querySelector('span')?.dataset.on).toBe('true');

        act(() => { vi.setSystemTime(local(2026, 12, 31, 23, 30)); vi.advanceTimersByTime(SEASON_CHECK_MS); });
        expect(hasClass()).toBe(false);
        expect(container.querySelector('span')?.dataset.on).toBe('false');
    });

    it('re-checks when the tab becomes visible again (e.g. laptop woke up in January)', () => {
        vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
        vi.setSystemTime(local(2026, 12, 31, 22, 0));
        render(<Probe />);
        expect(hasClass()).toBe(true);
        vi.setSystemTime(local(2027, 1, 2, 9, 0));
        act(() => { document.dispatchEvent(new Event('visibilitychange')); });
        expect(hasClass()).toBe(false);
    });

    it('keeps one shared watcher: the class stays while any consumer is mounted', () => {
        vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
        vi.setSystemTime(local(2026, 12, 10));
        const a = render(<Probe />);
        const b = render(<Probe />);
        a.unmount();
        expect(hasClass()).toBe(true);
        b.unmount();
        expect(hasClass()).toBe(false);
    });
});
