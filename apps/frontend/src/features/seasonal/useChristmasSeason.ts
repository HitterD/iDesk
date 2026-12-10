import { useSyncExternalStore } from 'react';
import { isChristmasSeason, XMAS_CLASS } from './christmasSeason';

/** Re-check hourly: short enough to flip within the hour after midnight, far below the 32-bit timer limit. */
export const SEASON_CHECK_MS = 60 * 60 * 1000;

/*
 * One shared watcher for every consumer: the first subscriber starts the hourly check and the
 * visibility/focus listeners, the last one stops them and removes the class from <html>.
 */
let active = false;
const listeners = new Set<() => void>();
let timer: number | undefined;

const applyClass = (on: boolean) => document.documentElement.classList.toggle(XMAS_CLASS, on);

function refresh(): void {
    const next = isChristmasSeason(new Date());
    applyClass(next);
    if (next === active) return;
    active = next;
    listeners.forEach((listener) => listener());
}

const onVisible = () => { if (!document.hidden) refresh(); };

function subscribe(listener: () => void): () => void {
    listeners.add(listener);
    if (listeners.size === 1) {
        refresh();
        timer = window.setInterval(refresh, SEASON_CHECK_MS);
        document.addEventListener('visibilitychange', onVisible);
        window.addEventListener('focus', refresh);
    }
    return () => {
        listeners.delete(listener);
        if (listeners.size > 0) return;
        window.clearInterval(timer);
        timer = undefined;
        document.removeEventListener('visibilitychange', onVisible);
        window.removeEventListener('focus', refresh);
        active = false;
        applyClass(false);
    };
}

const getSnapshot = () => (listeners.size > 0 ? active : isChristmasSeason(new Date()));
const getServerSnapshot = () => false;

/**
 * True during 1–31 December (local time). While at least one component uses it, `<html>` carries
 * `theme-xmas`; the class follows the calendar (hourly, and whenever the tab becomes visible again).
 */
export function useChristmasSeason(): boolean {
    return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
