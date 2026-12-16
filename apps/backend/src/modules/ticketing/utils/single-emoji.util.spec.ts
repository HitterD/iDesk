import { isSingleEmoji, MAX_REACTION_LENGTH } from './single-emoji.util';

describe('isSingleEmoji', () => {
    it.each(['👍', '❤️', '🙏', '👍🏽', '👨‍💻', '🧑‍🔧', '🇮🇩', '1️⃣', '✅', '🏳️‍🌈'])('accepts %s', (emoji) => {
        expect(isSingleEmoji(emoji)).toBe(true);
    });

    it.each(['', 'ok', 'a', '👍👍', 'ok 👍', ' 👍', '1', 'x'.repeat(MAX_REACTION_LENGTH + 1)])('refuses %p', (value) => {
        expect(isSingleEmoji(value)).toBe(false);
    });

    it('refuses values that are not text', () => {
        expect(isSingleEmoji(undefined)).toBe(false);
        expect(isSingleEmoji(42)).toBe(false);
    });
});
