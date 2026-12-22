import { pickAccountWithRoom, ROOM_AFTER_END_MINUTES, toMinutes } from '../account-pick';

describe('pickAccountWithRoom', () => {
    const end = toMinutes('10:00');

    it('skips an account booked again right at the end time', () => {
        const picked = pickAccountWithRoom([
            { account: 'zoom-1', nextStart: toMinutes('10:00') },
            { account: 'zoom-2', nextStart: null },
        ], end);
        expect(picked).toBe('zoom-2');
    });

    it('keeps the usual order when the first account has room', () => {
        const picked = pickAccountWithRoom([
            { account: 'zoom-1', nextStart: end + ROOM_AFTER_END_MINUTES },
            { account: 'zoom-2', nextStart: null },
        ], end);
        expect(picked).toBe('zoom-1');
    });

    it('takes the account with the most room when every one is tight', () => {
        const picked = pickAccountWithRoom([
            { account: 'zoom-1', nextStart: toMinutes('10:00') },
            { account: 'zoom-2', nextStart: toMinutes('10:15') },
            { account: 'zoom-3', nextStart: toMinutes('10:00') },
        ], end);
        expect(picked).toBe('zoom-2');
    });

    it('returns null without candidates', () => {
        expect(pickAccountWithRoom([], end)).toBeNull();
    });
});
