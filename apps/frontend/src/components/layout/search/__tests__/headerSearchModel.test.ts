import { beforeEach, describe, expect, it } from 'vitest';
import { enterTarget, flattenOptions, idleGroups, optionHref, resultGroups, ticketListPath, type HeaderSearchResponse } from '../headerSearchModel';
import { recordMenuUse, rememberRecentTicket } from '../searchHistory';
import type { MenuEntry } from '../searchMenuStore';

const menu: MenuEntry[] = [
    { key: 'dashboard', label: 'Dashboard', path: '/dashboard', group: 'Utama' },
    { key: 'tickets', label: 'IT Support Tickets', path: '/tickets/list', group: 'Tiket' },
    { key: 'kb', label: 'Knowledge Base', path: '/kb', group: 'Bantuan' },
    { key: 'settings', label: 'Pengaturan', path: '/settings' },
];

const ticket = (n: number) => ({ id: `t${n}`, ticketNumber: `081226-FIN-000${n}`, title: `Printer ${n}`, status: 'TODO', priority: 'LOW' });
const response = (count: number): HeaderSearchResponse => ({
    tickets: Array.from({ length: count }, (_, i) => ticket(i + 1)),
    users: [1, 2, 3, 4].map((i) => ({ id: `u${i}`, fullName: `Orang ${i}`, email: `o${i}@x.id` })),
    articles: [1, 2, 3, 4].map((i) => ({ id: `a${i}`, title: `Artikel printer ${i}` })),
});

beforeEach(() => localStorage.clear());

describe('resultGroups', () => {
    it('keeps the group order and limits, and ends with "see all"', () => {
        const groups = resultGroups('printer', response(9), menu);
        expect(groups.map((g) => g.id)).toEqual(['tickets', 'articles', 'people', 'all']);
        expect(groups.map((g) => g.options.length)).toEqual([6, 3, 3, 1]);
    });

    it('finds menu pages by label or group, every word required', () => {
        const groups = resultGroups('it tiket', undefined, menu);
        expect(groups).toHaveLength(1);
        expect(groups[0]).toMatchObject({ id: 'menu', options: [{ kind: 'menu', entry: { key: 'tickets' } }] });
    });

    it('offers no "see all" when no ticket matched', () => {
        expect(resultGroups('zzz', response(0), menu).some((g) => g.id === 'all')).toBe(false);
    });
});

describe('idleGroups', () => {
    it('shows recently opened tickets, then the most used menus', () => {
        rememberRecentTicket('me', { id: 't1', ticketNumber: '1', title: 'A' });
        rememberRecentTicket('me', { id: 't2', ticketNumber: '2', title: 'B' });
        recordMenuUse('me', 'kb');
        recordMenuUse('me', 'kb');
        recordMenuUse('me', 'settings');
        const groups = idleGroups('me', menu);
        expect(groups.map((g) => g.label)).toEqual(['Terakhir dibuka', 'Menu']);
        expect(groups[0].options.map((o) => (o.kind === 'ticket' ? o.id : ''))).toEqual(['t2', 't1']);
        expect(groups[1].options.slice(0, 2).map((o) => (o.kind === 'menu' ? o.entry.key : ''))).toEqual(['kb', 'settings']);
    });

    it('keeps each user apart', () => {
        rememberRecentTicket('me', { id: 't1', title: 'A' });
        expect(idleGroups('other', menu).some((g) => g.id === 'recent')).toBe(false);
    });
});

describe('enterTarget', () => {
    it('opens the exact ticket number, else the full list', () => {
        const options = flattenOptions(resultGroups('#081226-FIN-0002', response(3), menu));
        expect(enterTarget('#081226-FIN-0002', options)).toMatchObject({ kind: 'ticket', id: 't2' });
        expect(enterTarget('printer', options)).toMatchObject({ kind: 'all' });
        expect(enterTarget('zzz', [])).toBeNull();
    });
});

describe('links', () => {
    it('uses the first ticket queue the user has, and the real article route', () => {
        expect(ticketListPath(menu)).toBe('/tickets/list');
        expect(ticketListPath([{ key: 'web_dev_tickets', label: 'Web Dev', path: '/webdev/tickets' }])).toBe('/webdev/tickets');
        expect(ticketListPath([])).toBe('/tickets/list');
        expect(optionHref({ kind: 'article', id: 'a1', title: 'x' }, '/tickets/list')).toBe('/kb/articles/a1');
        expect(optionHref({ kind: 'person', id: 'u 1', fullName: 'x' }, '/tickets/list')).toBe('/tickets/list?req=u%201');
        expect(optionHref({ kind: 'all', query: 'printer lt 2' }, '/tickets/list')).toBe('/tickets/list?q=printer%20lt%202');
        expect(optionHref({ kind: 'ticket', id: 't9', title: 'x' }, '/x')).toBe('/tickets/t9');
    });
});
