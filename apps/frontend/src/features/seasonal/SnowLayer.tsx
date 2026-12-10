import { useEffect, useRef } from 'react';
import { createSnowField, FRAME_MS } from './snowField';

const REDUCED_MOTION = '(prefers-reduced-motion: reduce)';
/** Height of the sapphire topbar band (h-14): snow is white above it, blue-grey below in light mode. */
const TOPBAR_HEIGHT = 56;

interface SnowLayerProps {
    /** Full-screen chrome (login photo): every flake is white. */
    allChrome?: boolean;
}

const isDark = () => document.documentElement.classList.contains('dark');

/**
 * Falling snow over the whole viewport. `pointer-events: none` and a z-index below every overlay
 * (`.xm-snow` in christmas.css), so it never blocks a click. ~30 fps, paused while the tab is hidden,
 * a still frame under `prefers-reduced-motion: reduce`.
 */
export function SnowLayer({ allChrome = false }: SnowLayerProps) {
    const ref = useRef<HTMLCanvasElement>(null);

    useEffect(() => {
        const canvas = ref.current;
        if (!canvas) return;
        const motion = window.matchMedia?.(REDUCED_MOTION);
        let raf = 0;
        let last = 0;
        let field: ReturnType<typeof createSnowField> | null = null;

        const tick = (t: number) => {
            raf = requestAnimationFrame(tick);
            if (!field || t - last < FRAME_MS) return;
            last = t;
            field.step();
            field.draw();
        };
        const stop = () => { cancelAnimationFrame(raf); raf = 0; };
        const still = () => Boolean(motion?.matches);
        const run = () => {
            stop();
            if (!field || still() || document.hidden) return;
            raf = requestAnimationFrame(tick);
        };
        const build = () => {
            const w = window.innerWidth, h = window.innerHeight;
            field = createSnowField(canvas, w, h, still(), { chromeHeight: allChrome ? h : TOPBAR_HEIGHT, isDark });
            field.draw();
            run();
        };

        build();
        window.addEventListener('resize', build);
        document.addEventListener('visibilitychange', run);
        motion?.addEventListener?.('change', build);
        return () => {
            stop();
            window.removeEventListener('resize', build);
            document.removeEventListener('visibilitychange', run);
            motion?.removeEventListener?.('change', build);
        };
    }, [allChrome]);

    return <canvas ref={ref} className="xm-snow" aria-hidden="true" data-testid="xmas-snow" />;
}
