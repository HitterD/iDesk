import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { act, render, screen } from '@testing-library/react';
import { ChristmasSanta } from '../ChristmasDecor';

describe('ChristmasSanta reduced-motion placement', () => {
    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
    });

    it('recomputes --santa-x when the topbar greeting changes (route switch) and disconnects observers on unmount', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(new Date(2026, 11, 10, 8, 12));

        const disconnect = vi.fn();
        const observe = vi.fn();
        let resizeCb: ResizeObserverCallback | undefined;
        vi.stubGlobal('ResizeObserver', class {
            constructor(cb: ResizeObserverCallback) { resizeCb = cb; }
            observe = observe;
            unobserve = vi.fn();
            disconnect = disconnect;
        });

        let startRight = 220;
        let endLeft = 460;
        const rect = (left: number, right: number) => ({ left, right, width: right - left, top: 0, bottom: 56, height: 56, x: left, y: 0, toJSON: () => ({}) } as DOMRect);

        const { container, rerender, unmount } = render(
            <header>
                <ChristmasSanta variant="topbar" startSelector=".greeting > :last-child" endSelector=".hang" />
                <div className="greeting"><span>Halo</span></div>
                <div className="hang" />
            </header>,
        );

        const santa = screen.getByTestId('xmas-santa');
        const header = container.querySelector('header')!;
        const hang = container.querySelector('.hang')!;
        vi.spyOn(santa, 'getBoundingClientRect').mockImplementation(() => rect(0, 1200));
        vi.spyOn(hang, 'getBoundingClientRect').mockImplementation(() => rect(endLeft, 680));

        const spyStart = () => {
            const el = header.querySelector('.greeting > :last-child');
            if (el) vi.spyOn(el, 'getBoundingClientRect').mockImplementation(() => rect(0, startRight));
        };
        spyStart();
        act(() => { resizeCb?.([], {} as ResizeObserver); });
        // Midpoint of [220, 460] = 340; minus SANTA_STILL_WIDTH/2 (54) = 286
        expect(santa.style.getPropertyValue('--santa-x')).toBe('286px');
        expect(santa).not.toHaveClass('no-gap');

        // Simulate route change swapping the greeting for a wider page title, shrinking the gap.
        startRight = 400;
        rerender(
            <header>
                <ChristmasSanta variant="topbar" startSelector=".greeting > :last-child" endSelector=".hang" />
                <div className="greeting"><h1>Tiket</h1><span className="sprig" /></div>
                <div className="hang" />
            </header>,
        );
        spyStart();
        await act(async () => { await Promise.resolve(); });
        expect(santa).toHaveClass('no-gap');

        // Widen gap again via ResizeObserver.
        startRight = 260;
        endLeft = 500;
        act(() => { resizeCb?.([], {} as ResizeObserver); });
        // Midpoint of [260, 500] = 380; minus 54 = 326
        expect(santa.style.getPropertyValue('--santa-x')).toBe('326px');
        expect(santa).not.toHaveClass('no-gap');

        unmount();
        expect(disconnect).toHaveBeenCalled();
    });
});

describe('queue-toolbar.css contract', () => {
    const css = readFileSync('src/features/ticket-board/components/queue-toolbar.css', 'utf8');

    it('keeps 100% search width below 860px and disables seg-edge-fade mask', () => {
        expect(css).toMatch(/@media \(min-width: 860\.02px\) \{[^}]*\.queue-filters > \.queue-field \{ min-width: min\(200px, 100%\); \}/);
        expect(css).toMatch(/\.queue-filters \.queue-toggles \.portal-seg \{[^}]*mask-image: none;[^}]*animation: none;/);
    });
});
