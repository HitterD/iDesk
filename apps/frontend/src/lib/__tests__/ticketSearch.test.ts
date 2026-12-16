import { describe, expect, it } from 'vitest';
import { isExactTicketNumber, matchesTicketSearch, ticketSearchTokens } from '../ticketSearch';

const ticket = {
    title: 'Printer lantai 2 macet',
    description: 'Kertas nyangkut terus',
    ticketNumber: '081226-FIN-0001',
    user: { fullName: 'Ani Wijaya', employeeId: 'SJA-77123', email: 'ani@spj.co.id', department: { name: 'Finance' } },
    assignedTo: { fullName: 'Citra Lestari' },
};

describe('ticketSearchTokens', () => {
    it('lowercases, splits on spaces and drops the # before ticket numbers', () => {
        expect(ticketSearchTokens('  #081226-FIN-0001   Printer ')).toEqual(['081226-fin-0001', 'printer']);
        expect(ticketSearchTokens('')).toEqual([]);
        expect(ticketSearchTokens('# ')).toEqual([]);
    });
});

describe('matchesTicketSearch (same rule as the server)', () => {
    it.each([
        ['prin', true],
        ['macet printer', true],
        ['printer laptop', false],
        ['#081226-FIN-0001', true],
        ['FIN-0001', true],
        ['77123', true],
        ['ani@spj', true],
        ['finance', true],
        ['citra', true],
        ['nyangkut', true],
        ['', true],
    ])('%s → %s', (query, expected) => {
        expect(matchesTicketSearch(ticket, query)).toBe(expected);
    });

    it('accepts a department given as plain text', () => {
        expect(matchesTicketSearch({ title: 'x', user: { department: 'Legal' } }, 'legal')).toBe(true);
    });
});

describe('isExactTicketNumber', () => {
    it('matches one number with or without #, in any case, and nothing partial', () => {
        expect(isExactTicketNumber('#081226-fin-0001', '081226-FIN-0001')).toBe(true);
        expect(isExactTicketNumber('081226-FIN-0001', '081226-FIN-0001')).toBe(true);
        expect(isExactTicketNumber('FIN-0001', '081226-FIN-0001')).toBe(false);
        expect(isExactTicketNumber('081226-FIN-0001 printer', '081226-FIN-0001')).toBe(false);
        expect(isExactTicketNumber('081226-FIN-0001', null)).toBe(false);
    });
});
