import { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';

const POLL_CONNECTED_MS = 1_000;
const POLL_MAX_BACKOFF_MS = 60_000;
const PROBE_TIMEOUT_MS = 1_200;

/** Next delay: fast while the notifier answers, doubling up to a cap while it does not. */
export function nextPollDelay(currentMs: number, reachable: boolean): number {
    return reachable ? POLL_CONNECTED_MS : Math.min(currentMs * 2, POLL_MAX_BACKOFF_MS);
}

/**
 * In-app sections the notifier links to. FRONTEND_URL may list several origins (LAN and public),
 * so a link built on another iDesk address is mapped to the same path here instead of leaving the app.
 */
const NOTIFIER_PATH_PREFIXES = ['/tickets/', '/hardware-requests/', '/eform-access/'];

/**
 * Validate a redirect target coming from the local desktop notifier.
 * Accepts same-origin relative paths ("/x", never "//host") and absolute URLs on the current origin.
 * An absolute http(s) URL on another origin is only accepted for the known notifier sections, and
 * then only its path is used, so the page never leaves this origin. Returns null to ignore the target.
 */
export function toInternalRedirectPath(target: unknown, origin: string = window.location.origin): string | null {
    if (typeof target !== 'string') return null;
    const value = target.trim();
    if (!value || value.startsWith('//') || value.includes('\\')) return null;
    let parsed: URL;
    try {
        parsed = new URL(value, origin);
    } catch {
        return null;
    }
    const internalPath = parsed.pathname + parsed.search + parsed.hash;
    if (parsed.origin === origin) return internalPath;
    const isHttp = parsed.protocol === 'http:' || parsed.protocol === 'https:';
    if (isHttp && NOTIFIER_PATH_PREFIXES.some((prefix) => parsed.pathname.startsWith(prefix))) {
        return internalPath;
    }
    return null;
}

/**
 * Hook to automatically synchronize and direct the currently open iDesk web page
 * when the user clicks "Buka & Tindak Lanjuti di iDesk Web" from the SJA Notifier
 * desktop popup or Windows toast notification.
 */
export const useDesktopNotifierSync = () => {
    const navigate = useNavigate();
    const lastTimestampRef = useRef<number>(0);

    useEffect(() => {
        let isCancelled = false;
        let timer: ReturnType<typeof setTimeout> | undefined;
        let delay = POLL_CONNECTED_MS;

        // Most users never run the desktop notifier: back off instead of a refused request every second.
        const schedule = (reachable: boolean) => {
            if (isCancelled) return;
            delay = nextPollDelay(delay, reachable);
            if (document.hidden) return; // resumed by visibilitychange
            timer = setTimeout(tick, delay);
        };

        const tick = async () => {
            schedule(await checkPendingRedirect());
        };

        const checkPendingRedirect = async (): Promise<boolean> => {
            try {
                const res = await fetch('http://127.0.0.1:19876/pending-redirect?consume=true', {
                    method: 'GET',
                    headers: { 'Accept': 'application/json' },
                    signal: AbortSignal.timeout(PROBE_TIMEOUT_MS)
                });

                if (!res.ok || isCancelled) return true;

                const data = await res.json();
                if (data?.hasRedirect && data?.redirectUrl && data.timestamp > lastTimestampRef.current) {
                    lastTimestampRef.current = data.timestamp;
                    const internalPath = toInternalRedirectPath(data.redirectUrl);
                    // Anything that is not an in-app path is ignored: never hand the page to an arbitrary URL.
                    if (internalPath) {
                        toast.success('Mengarahkan ke halaman tindak lanjut...', {
                            description: `Membuka ${internalPath}`,
                            duration: 3500
                        });
                        navigate(internalPath);
                    }
                }
                return true;
            } catch {
                // Desktop app not running (or not reachable)
                return false;
            }
        };

        const onVisibilityChange = () => {
            if (document.hidden || isCancelled) return;
            clearTimeout(timer);
            void tick();
        };

        document.addEventListener('visibilitychange', onVisibilityChange);
        void tick();
        return () => {
            isCancelled = true;
            clearTimeout(timer);
            document.removeEventListener('visibilitychange', onVisibilityChange);
        };
    }, [navigate]);
};
