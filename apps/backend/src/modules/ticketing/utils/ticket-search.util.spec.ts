import { containsPattern, MAX_SEARCH_TOKENS, ticketSearchRank, ticketSearchTokens } from './ticket-search.util';

describe('ticketSearchTokens', () => {
    it('splits into lowercase words and drops the # the UI shows before ticket numbers', () => {
        expect(ticketSearchTokens('  #091126-IND-0004 ')).toEqual(['091126-ind-0004']);
        expect(ticketSearchTokens('Komputer   MATI')).toEqual(['komputer', 'mati']);
        expect(ticketSearchTokens('# ##')).toEqual([]);
        expect(ticketSearchTokens(undefined)).toEqual([]);
    });

    it('keeps at most a fixed number of words', () => {
        const many = Array.from({ length: 20 }, (_, i) => `w${i}`).join(' ');
        expect(ticketSearchTokens(many)).toHaveLength(MAX_SEARCH_TOKENS);
    });
});

describe('containsPattern', () => {
    it('takes LIKE wildcards in the typed text literally', () => {
        expect(containsPattern('kompu')).toBe('%kompu%');
        expect(containsPattern('100%')).toBe('%100\\%%');
        expect(containsPattern('a_b\\c')).toBe('%a\\_b\\\\c%');
    });
});

describe('ticketSearchRank', () => {
    const ticket = { ticketNumber: '091126-IND-0004', title: 'KOMPUTER MATI TIDAK BISA NYALA' };

    it('puts the exact number first, then a partial number, then a title match', () => {
        expect(ticketSearchRank(ticket, '#091126-IND-0004')).toBe(0);
        expect(ticketSearchRank(ticket, 'IND-0004')).toBe(1);
        expect(ticketSearchRank(ticket, 'nyala kompu')).toBe(2);
        expect(ticketSearchRank(ticket, 'Dwi')).toBe(3);
    });
});
