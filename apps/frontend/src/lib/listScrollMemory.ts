/** Ticket list pages whose scroll position survives a trip into a ticket and back. */
const LIST_PATHS: readonly string[] = [
    '/tickets/list',
    '/manager/tickets',
    '/tickets/oracle-k2',
    '/tickets/web-developer',
    '/tickets/mobile-developer',
];

const positions = new Map<string, number>();

export const isScrollRemembered = (pathname: string) => LIST_PATHS.includes(pathname);

const keyOf = (pathname: string, search: string) => `${pathname}${search}`;

/** Remember where a list was scrolled to, keyed by its full URL (filters + page), when leaving it. */
export function rememberListScroll(pathname: string, search: string, top: number) {
    if (isScrollRemembered(pathname)) positions.set(keyOf(pathname, search), top);
}

/** Position to restore for this exact list URL, or 0 for a fresh navigation. */
export function recallListScroll(pathname: string, search: string, restore: boolean): number {
    if (!restore || !isScrollRemembered(pathname)) return 0;
    return positions.get(keyOf(pathname, search)) ?? 0;
}

export const clearListScrollMemory = () => positions.clear();
