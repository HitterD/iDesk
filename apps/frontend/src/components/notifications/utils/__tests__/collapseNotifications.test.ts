import { describe, it, expect } from 'vitest';
import { collapseNotifications } from '../notification.utils';
import { Notification, NotificationCategory, NotificationType } from '../../types/notification.types';

const make = (id: string, extra: Partial<Notification>): Notification => ({
    id,
    type: NotificationType.TICKET_REPLY,
    category: NotificationCategory.CATEGORY_TICKET,
    title: id,
    message: '',
    isRead: true,
    createdAt: '2026-12-16T03:00:00.000Z',
    ...extra,
});

describe('collapseNotifications', () => {
    it('folds replies of one ticket into the newest row and keeps the order', () => {
        const rows = collapseNotifications([
            make('a', { ticketId: 't-1', isRead: false }),
            make('b', { ticketId: 't-2' }),
            make('c', { ticketId: 't-1', isRead: true }),
            make('d', { ticketId: 't-1', isRead: false }),
        ]);
        expect(rows.map(r => r.id)).toEqual(['a', 'b']);
        expect(rows[0].groupIds).toEqual(['a', 'c', 'd']);
        expect(rows[0].unreadIds).toEqual(['a', 'd']);
        expect(rows[0].isRead).toBe(false);
    });

    it('folds the steps of one hardware request, but not different requests', () => {
        const hw = { type: NotificationType.SYSTEM, category: NotificationCategory.CATEGORY_HARDWARE };
        const rows = collapseNotifications([
            make('s2', { ...hw, referenceId: 'req-1_approved' }),
            make('s1', { ...hw, referenceId: 'req-1_submitted' }),
            make('x', { ...hw, referenceId: 'req-2_submitted' }),
        ]);
        expect(rows.map(r => [r.id, r.groupIds.length])).toEqual([['s2', 2], ['x', 1]]);
    });

    it('never folds a notification that waits for an acknowledgement', () => {
        const rows = collapseNotifications([
            make('k1', { ticketId: 't-1', requiresAcknowledge: true }),
            make('k2', { ticketId: 't-1' }),
        ]);
        expect(rows).toHaveLength(2);
    });
});
