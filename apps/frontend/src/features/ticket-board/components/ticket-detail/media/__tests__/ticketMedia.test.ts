import { describe, expect, it } from 'vitest';
import { collectTicketMedia, formatDuration, stepIndex, type MediaSourceMessage } from '../ticketMedia';

const msg = (id: string, createdAt: string, attachments: string[], extra: Partial<MediaSourceMessage> = {}): MediaSourceMessage => ({
    id,
    createdAt,
    content: '',
    attachments,
    sender: { id: `u-${id}`, fullName: `Sender ${id}` },
    ...extra,
});

describe('collectTicketMedia', () => {
    it('lists pictures and videos oldest first, in attachment order within a message', () => {
        const messages = [
            msg('late', '2026-12-14T10:00:00Z', ['/uploads/c.png']),
            msg('early', '2026-12-14T08:00:00Z', ['/uploads/a.jpg', '/uploads/b.mp4']),
        ];

        const items = collectTicketMedia(messages, true);

        expect(items.map((i) => [i.messageId, i.kind])).toEqual([
            ['early', 'image'],
            ['early', 'video'],
            ['late', 'image'],
        ]);
        expect(items[0].url).toContain('/uploads/a.jpg');
        expect(items[0].sender?.fullName).toBe('Sender early');
    });

    it('leaves out documents, deleted messages and legacy Telegram ids', () => {
        const items = collectTicketMedia([
            msg('a', '2026-12-14T08:00:00Z', ['/uploads/form.pdf', '/uploads/sheet.xlsx', 'telegram:photo:abc']),
            msg('b', '2026-12-14T09:00:00Z', ['/uploads/gone.jpg'], { isDeleted: true }),
        ], true);

        expect(items).toEqual([]);
    });

    it('hides internal-note media from viewers who cannot see internal notes', () => {
        const messages = [msg('note', '2026-12-14T08:00:00Z', ['/uploads/n.jpg'], { isInternal: true })];

        expect(collectTicketMedia(messages, false)).toHaveLength(0);
        expect(collectTicketMedia(messages, true)).toHaveLength(1);
    });

    it('uses the original file name and the message text as caption; system cards cannot be replied to', () => {
        const items = collectTicketMedia([
            msg('a', '2026-12-14T08:00:00Z', ['/uploads/123.jpg'], {
                content: 'Layar biru tiap pagi',
                attachmentInfo: [{ path: '/uploads/123.jpg', name: 'Layar.jpg', size: 1, mime: 'image/jpeg' }],
            }),
            msg('sys', '2026-12-14T09:00:00Z', ['/uploads/proof.jpg'], { isSystemMessage: true, content: 'Tiket selesai' }),
        ], true);

        expect(items[0]).toMatchObject({ name: 'Layar.jpg', caption: 'Layar biru tiap pagi', canReply: true });
        expect(items[1]).toMatchObject({ canReply: false, caption: undefined });
    });

    it('drops the bridge placeholder "[Photo]" as caption', () => {
        const [item] = collectTicketMedia([msg('a', '2026-12-14T08:00:00Z', ['/uploads/x.jpg'], { content: '[Photo]' })], true);
        expect(item.caption).toBeUndefined();
    });
});

describe('stepIndex', () => {
    it('moves one step either way', () => {
        expect(stepIndex(2, 1, 5)).toBe(3);
        expect(stepIndex(2, -1, 5)).toBe(1);
    });

    it('stops at the first and the last item instead of wrapping', () => {
        expect(stepIndex(0, -1, 5)).toBe(0);
        expect(stepIndex(4, 1, 5)).toBe(4);
        expect(stepIndex(0, 1, 0)).toBe(0);
    });
});

describe('formatDuration', () => {
    it.each([[0, '0:00'], [42, '0:42'], [75.9, '1:15'], [3725, '1:02:05']])('%s s -> %s', (s, text) => {
        expect(formatDuration(s)).toBe(text);
    });

    it('is empty while the length is unknown', () => {
        expect(formatDuration(undefined)).toBe('');
        expect(formatDuration(Number.NaN)).toBe('');
        expect(formatDuration(Infinity)).toBe('');
    });
});
