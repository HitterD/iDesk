import { TicketStatus as S } from '../entities/ticket.entity';
import { decideLinkedMove } from './linked-request-transition.util';

const strict = (from: S, target: S, reopenResolved = false) => decideLinkedMove({ from, target, reopenResolved, strict: true });
const loose = (from: S, target: S, reopenResolved = false) => decideLinkedMove({ from, target, reopenResolved, strict: false });

describe('decideLinkedMove', () => {
    // B1: the seven cases reproduced in audit-2 (review/sign/re-review with the ticket already at, or before, the target).
    it.each([
        ['review "Tanpa persetujuan" on a new ticket', S.TODO, S.IN_PROGRESS, 'move'],
        ['review "Tanpa persetujuan" on an IN_PROGRESS ticket', S.IN_PROGRESS, S.IN_PROGRESS, 'stay'],
        ['manager signs while the ticket is already held (legacy data)', S.WAITING_VENDOR, S.IN_PROGRESS, 'move'],
        ['re-review after sent back to IT', S.IN_PROGRESS, S.IN_PROGRESS, 'stay'],
        ['review of a ticket an agent resolved by hand', S.RESOLVED, S.IN_PROGRESS, 'move'],
    ])('B1 strict: %s → %s', (_label, from, target, kind) => {
        expect(strict(from, target).kind).toBe(kind);
    });

    it('same status is a no-op, never a conflict', () => {
        for (const status of Object.values(S)) expect(strict(status, status)).toEqual({ kind: 'stay' });
    });

    it('closed and cancelled tickets refuse a strict step with the FINAL cause', () => {
        expect(strict(S.CLOSED, S.IN_PROGRESS)).toEqual({ kind: 'blocked', reason: 'FINAL' });
        expect(strict(S.CANCELLED, S.RESOLVED)).toEqual({ kind: 'blocked', reason: 'FINAL' });
    });

    it('B4: a RESOLVED ticket can still be cancelled (reject/withdraw) and closed', () => {
        expect(strict(S.RESOLVED, S.CANCELLED).kind).toBe('move');
        expect(strict(S.RESOLVED, S.CLOSED).kind).toBe('move');
    });

    it('a RESOLVED ticket refuses a vendor wait with the RESOLVED cause', () => {
        expect(strict(S.RESOLVED, S.WAITING_VENDOR)).toEqual({ kind: 'blocked', reason: 'RESOLVED' });
    });

    it('outside request-flow, IN_PROGRESS only resumes a waiting ticket and leaves a resolved one alone', () => {
        expect(loose(S.WAITING_VENDOR, S.IN_PROGRESS).kind).toBe('move');
        expect(loose(S.TODO, S.IN_PROGRESS).kind).toBe('stay');
        expect(loose(S.RESOLVED, S.IN_PROGRESS).kind).toBe('blocked');
        expect(loose(S.RESOLVED, S.IN_PROGRESS, true).kind).toBe('move');
    });

    it('an issue report only reopens a resolved ticket', () => {
        expect(strict(S.IN_PROGRESS, S.IN_PROGRESS, true).kind).toBe('stay');
        expect(strict(S.TODO, S.IN_PROGRESS, true).kind).toBe('stay');
    });
});
