import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useChristmasSeason } from './useChristmasSeason';
import { christmasAssetCss } from './christmasAssets';
import { HANG_SETS, hangSvg, SANTA_SVG, sprigSvg } from './christmasOrnaments';
import { SnowLayer } from './SnowLayer';

/*
 * Decoration layers for the Christmas theme. Each renders nothing outside 1–31 December. All are
 * aria-hidden and `pointer-events: none` (christmas.css). The SVG strings come from constants in
 * christmasOrnaments.ts (no user input), so injecting them is safe.
 */

const ASSET_STYLE_ID = 'idesk-xmas-assets';

/** Inject the procedural art (custom properties) once, while the season is on. */
function useAssetStyles(on: boolean): void {
    useEffect(() => {
        if (!on || document.getElementById(ASSET_STYLE_ID)) return;
        const style = document.createElement('style');
        style.id = ASSET_STYLE_ID;
        style.textContent = christmasAssetCss();
        document.head.appendChild(style);
    }, [on]);
}

/** Unique, SVG-id-safe prefix per instance (gradient ids must not collide). */
const useSvgId = (prefix: string) => `${prefix}${useId().replace(/[^a-zA-Z0-9]/g, '')}`;

const Svg = ({ html, className }: { html: string; className: string }) => (
    <span className={className} aria-hidden="true" dangerouslySetInnerHTML={{ __html: html }} />
);

/** App-wide, rendered once: keeps `<html class="theme-xmas">` in step with the calendar and injects the art. */
export function ChristmasSeason() {
    useAssetStyles(useChristmasSeason());
    return null;
}

/** Snow over a layout (ICT, requester, login). `allChrome`: every flake white (login photo). */
export function ChristmasSnow({ allChrome = false }: { allChrome?: boolean }) {
    return useChristmasSeason() ? <SnowLayer allChrome={allChrome} /> : null;
}

/** Snowy pine sprig with two baubles and holly (topbar title, requester logo, login card corner). */
export function ChristmasSprig({ big = false, className = '' }: { big?: boolean; className?: string }) {
    const on = useChristmasSeason();
    const id = useSvgId('xs');
    const html = useMemo(() => sprigSvg(id, big), [id, big]);
    return on ? <Svg html={html} className={`xm-sprig ${big ? 'is-big' : ''} ${className}`} /> : null;
}

type HangSet = keyof typeof HANG_SETS;

/** Ornaments hanging on thin gold threads, swaying gently. */
export function ChristmasOrnaments({ set, className = '' }: { set: HangSet; className?: string }) {
    const on = useChristmasSeason();
    const id = useSvgId('hg');
    const html = useMemo(() => {
        const s = HANG_SETS[set];
        return hangSvg(id, s.w, s.h, s.items);
    }, [id, set]);
    return on ? <Svg html={html} className={`xm-hang-wrap is-${set} ${className}`} /> : null;
}

const SANTA_STILL_WIDTH = 108;

/**
 * Santa's sleigh crossing the topbar band behind its content, once every ~70 s. Under reduced motion it
 * parks in the gap between `startSelector` and `endSelector` (or hides when there is no room).
 */
export function ChristmasSanta({ variant, startSelector, endSelector }: { variant: 'topbar' | 'login'; startSelector?: string; endSelector?: string }) {
    const on = useChristmasSeason();
    const ref = useRef<HTMLDivElement>(null);
    const [park, setPark] = useState<{ x: number; fits: boolean }>({ x: 0, fits: true });

    useEffect(() => {
        const el = ref.current;
        const bar = el?.parentElement;
        if (!on || !el || !bar || variant === 'login') return;
        const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => place()) : null;
        const observeTargets = () => {
            if (!ro) return;
            ro.disconnect();
            ro.observe(bar);
            const start = startSelector ? bar.querySelector(startSelector) : null;
            const end = endSelector ? bar.querySelector(endSelector) : null;
            if (start) ro.observe(start.parentElement && start.parentElement !== bar ? start.parentElement : start);
            if (end) ro.observe(end);
        };
        const place = () => {
            const host = el.getBoundingClientRect();
            const start = startSelector ? bar.querySelector(startSelector)?.getBoundingClientRect() : undefined;
            const end = endSelector ? bar.querySelector(endSelector)?.getBoundingClientRect() : undefined;
            const a = start ? start.right : host.left;
            const b = end ? end.left : host.right;
            el.style.setProperty('--fw', `${Math.round(host.width)}px`);
            const x = Math.round((a + b) / 2 - SANTA_STILL_WIDTH / 2 - host.left);
            const fits = b - a >= SANTA_STILL_WIDTH;
            setPark((prev) => (prev.x === x && prev.fits === fits ? prev : { x, fits }));
        };
        place();
        observeTargets();
        const mo = typeof MutationObserver !== 'undefined'
            ? new MutationObserver((mutations) => {
                if (mutations.every((m) => el.contains(m.target))) return;
                observeTargets();
                place();
            })
            : null;
        mo?.observe(bar, { childList: true, subtree: true, characterData: true });
        window.addEventListener('resize', place);
        return () => {
            window.removeEventListener('resize', place);
            ro?.disconnect();
            mo?.disconnect();
        };
    }, [on, variant, startSelector, endSelector]);

    if (!on) return null;
    return (
        <div ref={ref} aria-hidden="true" data-testid="xmas-santa"
            className={`xm-santa is-${variant}${park.fits ? '' : ' no-gap'}`}
            style={{ ['--santa-x' as string]: `${park.x}px` }}>
            <div className="xm-santa-fly">
                <span className="xm-santa-art" dangerouslySetInnerHTML={{ __html: SANTA_SVG }} />
                <i className="xm-trail" />
            </div>
        </div>
    );
}

/** Login screen extras: snow drift along the bottom. */
export function ChristmasDrift() {
    const on = useChristmasSeason();
    return on ? <div className="xm-drift" aria-hidden="true" /> : null;
}

/** "Selamat Natal & Tahun Baru" under the login logo, in the normal iDesk text colour. */
export function ChristmasGreeting() {
    const on = useChristmasSeason();
    return on ? <p className="xm-wish">Selamat Natal &amp; Tahun Baru</p> : null;
}

/** Snow cap along the rounded top of the content sheet, right under the topbar band. */
export function ChristmasSheetCap() {
    const on = useChristmasSeason();
    return on ? <div className="xm-sheet-cap hidden lg:block" aria-hidden="true" /> : null;
}
