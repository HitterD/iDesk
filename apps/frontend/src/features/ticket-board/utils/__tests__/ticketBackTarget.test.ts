import { describe, expect, it } from 'vitest';
import { resolveTicketBackTarget } from '../ticketBackTarget';

describe('resolveTicketBackTarget', () => {
    it('prefers location.state.from and keeps its filters', () => {
        expect(resolveTicketBackTarget({ state: { from: '/manager/tickets?q=x&page=2' }, search: '' }))
            .toEqual({ path: '/manager/tickets?q=x&page=2', label: 'Kembali ke Tiket Manager' });
    });

    it('falls back to ?from=, handling team, then the list', () => {
        expect(resolveTicketBackTarget({ state: null, search: '?from=kanban' }).path).toBe('/kanban');
        expect(resolveTicketBackTarget({ state: null, search: '', handlingTeam: 'WEB_DEV' }).path).toBe('/tickets/web-developer');
        expect(resolveTicketBackTarget({ state: null, search: '' }).path).toBe('/tickets/list');
    });

    it('rejects non-local from values', () => {
        expect(resolveTicketBackTarget({ state: { from: 'https://evil' }, search: '' }).path).toBe('/tickets/list');
        expect(resolveTicketBackTarget({ state: { from: '//evil.example/x' }, search: '' }).path).toBe('/tickets/list');
        expect(resolveTicketBackTarget({ state: { from: '/\\evil.example' }, search: '' }).path).toBe('/tickets/list');
    });
});
