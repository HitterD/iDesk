/**
 * Tells whether a reaction is one emoji. The chat lets people react with any emoji from its picker,
 * so the server no longer keeps a fixed list; it only refuses text, several emoji, or anything too
 * long for the reaction column (varchar(16)).
 */
export const MAX_REACTION_LENGTH = 16;

// Built at runtime: the backend targets ES2017, where Unicode property escapes cannot be written literally.
const PICTOGRAPHIC = new RegExp('\\p{Extended_Pictographic}|\\p{Regional_Indicator}|\\u20E3', 'u');
// A single emoji: one pictograph, then skin tones, variation selectors, keycaps or tags, optionally
// joined to more pictographs with zero-width joiners (👨‍💻), or a pair of regional indicators (a flag).
const SINGLE_EMOJI = new RegExp(
    '^(?:\\p{Regional_Indicator}{2}'
    + '|[0-9#*]\\uFE0F?\\u20E3'
    + '|\\p{Extended_Pictographic}[\\uFE0E\\uFE0F\\p{Emoji_Modifier}\\u{E0020}-\\u{E007F}]*'
    + '(?:\\u200D\\p{Extended_Pictographic}[\\uFE0E\\uFE0F\\p{Emoji_Modifier}]*)*)$',
    'u',
);

export function isSingleEmoji(value: unknown): value is string {
    if (typeof value !== 'string') return false;
    if (value.length === 0 || value.length > MAX_REACTION_LENGTH) return false;
    return PICTOGRAPHIC.test(value) && SINGLE_EMOJI.test(value);
}
