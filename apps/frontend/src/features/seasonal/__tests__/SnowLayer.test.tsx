import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { render } from '@testing-library/react';
import { SnowLayer } from '../SnowLayer';
import { flakeCount, MAX_FLAKES, STILL_FLAKES } from '../snowField';

/** Minimal 2D context: jsdom has no canvas. */
const ctx = () => ({
    setTransform: vi.fn(), clearRect: vi.fn(), drawImage: vi.fn(), save: vi.fn(), restore: vi.fn(), translate: vi.fn(), rotate: vi.fn(),
    beginPath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), stroke: vi.fn(), fillRect: vi.fn(),
    createRadialGradient: () => ({ addColorStop: vi.fn() }), globalAlpha: 1,
});

function mockMotion(reduced: boolean) {
    window.matchMedia = vi.fn().mockReturnValue({ matches: reduced, addEventListener: vi.fn(), removeEventListener: vi.fn() }) as unknown as typeof window.matchMedia;
}

describe('flakeCount', () => {
    it('scales with screen area and caps at ~120 (60 when still)', () => {
        expect(flakeCount(1440, 900, false)).toBe(MAX_FLAKES);
        expect(flakeCount(1440, 900, true)).toBe(STILL_FLAKES);
        expect(flakeCount(390, 844, false)).toBe(Math.round((390 * 844) / 9000));
    });
});

describe('SnowLayer', () => {
    let raf: ReturnType<typeof vi.fn>;
    const originalMatchMedia = window.matchMedia;

    beforeEach(() => {
        vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => ctx() as unknown as CanvasRenderingContext2D);
        raf = vi.fn().mockReturnValue(1);
        vi.stubGlobal('requestAnimationFrame', raf);
        vi.stubGlobal('cancelAnimationFrame', vi.fn());
    });
    afterEach(() => {
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
        window.matchMedia = originalMatchMedia;
        Object.defineProperty(document, 'hidden', { configurable: true, value: false });
    });

    it('is a decorative, unclickable canvas', () => {
        mockMotion(false);
        const { getByTestId } = render(<SnowLayer />);
        const canvas = getByTestId('xmas-snow');
        expect(canvas.tagName).toBe('CANVAS');
        expect(canvas).toHaveAttribute('aria-hidden', 'true');
        expect(canvas).toHaveClass('xm-snow');
    });

    it('animates when motion is allowed', () => {
        mockMotion(false);
        render(<SnowLayer />);
        expect(raf).toHaveBeenCalled();
    });

    it('draws one still frame and never animates under prefers-reduced-motion', () => {
        mockMotion(true);
        render(<SnowLayer />);
        expect(raf).not.toHaveBeenCalled();
    });

    it('pauses while the tab is hidden', () => {
        mockMotion(false);
        Object.defineProperty(document, 'hidden', { configurable: true, value: true });
        render(<SnowLayer />);
        expect(raf).not.toHaveBeenCalled();
    });

    it('removes its listeners on unmount', () => {
        mockMotion(false);
        const remove = vi.spyOn(document, 'removeEventListener');
        const { unmount } = render(<SnowLayer />);
        unmount();
        expect(remove).toHaveBeenCalledWith('visibilitychange', expect.any(Function));
    });
});

describe('christmas.css contract', () => {
    const css = readFileSync('src/features/seasonal/christmas.css', 'utf8');

    it('keeps snow under every overlay and out of the pointer path', () => {
        expect(css).toMatch(/\.xm-snow \{[^}]*pointer-events: none;[^}]*z-index: 45;/);
        expect(css).toMatch(/\.xm-santa \{[^}]*pointer-events: none;[^}]*z-index: 0;/);
    });

    it('holds every animation still under prefers-reduced-motion', () => {
        expect(css).toMatch(/prefers-reduced-motion: reduce\) \{[^]*\.xm-sway, \.xm-gallop \{ animation: none !important; \}/);
        expect(css).toMatch(/prefers-reduced-motion: reduce\) \{[^]*\.xm-santa-fly \{ animation: none !important;/);
    });

    it('never restyles status/priority badges or Zoom booking colours', () => {
        expect(css).not.toMatch(/ticket-tone-|ticket-pill|zm-bk|zm-now|is-mine|is-blocked|fc-event/);
    });

    it('protects the search placeholder from the frost (text stops 44px before the right edge)', () => {
        expect(css).toContain('html.theme-xmas .queue-field input { margin-right: 44px; text-overflow: ellipsis; }');
        expect(css).toContain('background-size: 96px 34px');
    });
});
