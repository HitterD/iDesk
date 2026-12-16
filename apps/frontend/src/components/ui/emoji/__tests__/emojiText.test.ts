import { describe, expect, it } from 'vitest';
import { emojiCategories, emojiName, graphemes, isSingleEmoji, searchEmoji, stickerMotion } from '../emojiText';

describe('isSingleEmoji', () => {
    it.each(['👍', '❤️', ' 🙏 ', '👍🏽', '👨‍💻', '🇮🇩', '1️⃣', '🎉'])('treats %p as a sticker', (text) => {
        expect(isSingleEmoji(text)).toBe(true);
    });

    it.each(['', '   ', 'ok', 'ok 👍', '👍👍', '1', null, undefined])('keeps %p as a normal message', (text) => {
        expect(isSingleEmoji(text)).toBe(false);
    });
});

describe('stickerMotion', () => {
    it('gives each kind of emoji its own short movement', () => {
        expect(stickerMotion('❤️')).toBe('beat');
        expect(stickerMotion('👍')).toBe('wiggle');
        expect(stickerMotion('🎉')).toBe('party');
        expect(stickerMotion('😂')).toBe('shake');
        expect(stickerMotion('🖨️')).toBe('float');
    });
});

describe('emoji catalog', () => {
    it('offers eight categories and hundreds of distinct emoji', () => {
        const categories = emojiCategories();
        expect(categories).toHaveLength(8);
        const all = new Set(categories.flatMap((category) => category.list));
        expect(all.size).toBeGreaterThanOrEqual(400);
        categories.forEach((category) => category.list.forEach((emoji) => expect(isSingleEmoji(emoji)).toBe(true)));
    });

    it('finds emoji by Indonesian words', () => {
        expect(searchEmoji('terima kasih')).toContain('🙏');
        expect(searchEmoji('printer')).toContain('🖨️');
        expect(searchEmoji('zzzz-tidak-ada')).toEqual([]);
        expect(searchEmoji('   ')).toEqual([]);
    });

    it('names an emoji by its first keyword and falls back to the emoji', () => {
        expect(emojiName('😀')).toBe('Senyum');
        expect(emojiName('🦕')).toBe('🦕');
    });

    it('keeps skin tones and joined emoji whole', () => {
        expect(graphemes('👍🏽👨‍💻')).toEqual(['👍🏽', '👨‍💻']);
    });
});
